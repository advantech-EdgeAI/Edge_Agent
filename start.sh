#!/bin/bash
set -e

# Resolve the directory this script lives in (the project root)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Load the token from .env if the environment variable isn't already set
if [ -z "$HUGGINGFACE_TOKEN" ] && [ -f "$SCRIPT_DIR/.env" ]; then
    source "$SCRIPT_DIR/.env"
fi
# Missing HuggingFace models download on first use - public ones without a token, gated ones with a
# valid HUGGINGFACE_TOKEN (2026-12-02; before that no token meant offline) - but only when huggingface.co is
# reachable: with no internet (a site whose only network port links two machines) online mode makes
# every HuggingFace call wait for the network, so it starts offline too (2026-11-18).
HUB_HOST=${EDGE_AGENT_HUB_HOST:-huggingface.co}
HUB_PORT=${EDGE_AGENT_HUB_PORT:-443}
hub_reachable() {
    # DNS lookup + TCP connect, given up after 4 s (a DNS server that never answers, no route)
    timeout 4 bash -c "exec 3<>/dev/tcp/$HUB_HOST/$HUB_PORT" 2>/dev/null
}
# 401/403 from whoami = HuggingFace refuses this token (revoked, expired). Any other answer, or none, keeps
# it: a network hiccup must not drop a good token. The token only ever goes to the hub itself.
token_refused() {
    local url=${EDGE_AGENT_HUB_WHOAMI_URL:-https://$HUB_HOST/api/whoami-v2}
    local code
    code=$(curl -s -o /dev/null -w '%{http_code}' -m 4 -H "Authorization: Bearer $HUGGINGFACE_TOKEN" "$url" 2>/dev/null) || true
    [ "$code" = "401" ] || [ "$code" = "403" ]
}
if hub_reachable; then
    if [ -n "$HUGGINGFACE_TOKEN" ] && token_refused; then
        # a refused token makes HuggingFace refuse even public downloads: start without it (2026-12-02)
        echo "The HUGGINGFACE_TOKEN in .env was not accepted by HuggingFace (revoked or expired): starting without it -"
        echo "  public models still download; gated ones need a new token in .env."
        HUGGINGFACE_TOKEN=""
    fi
    if [ -n "$HUGGINGFACE_TOKEN" ]; then
        HF_ARGS=(--env HUGGINGFACE_TOKEN="$HUGGINGFACE_TOKEN")
    else
        # no token: public models download, gated ones need one (custom vLLM models, 2026-12-02)
        [ -f "$SCRIPT_DIR/.env" ] || echo "No HUGGINGFACE_TOKEN (.env): public models download on first use; gated models need HUGGINGFACE_TOKEN=hf_... in .env."
        HF_ARGS=()
    fi
elif [ -n "$HUGGINGFACE_TOKEN" ]; then
    echo "Cannot reach $HUB_HOST: starting offline - models are read from data/models only."
    HF_ARGS=(--env HUGGINGFACE_TOKEN="$HUGGINGFACE_TOKEN" --env HF_HUB_OFFLINE=1 --env TRANSFORMERS_OFFLINE=1)
else
    echo "No HUGGINGFACE_TOKEN (.env) and $HUB_HOST cannot be reached: starting offline - models are read from data/models only."
    HF_ARGS=(--env HF_HUB_OFFLINE=1 --env TRANSFORMERS_OFFLINE=1)
fi

echo "=== [1/4] Checking SSD mount status ==="
# "mount /ssd" (single-arg form) only works if /etc/fstab has a line whose
# mount-point column is exactly /ssd - it looks up the device from fstab,
# it does not mount "whatever disk happens to be plugged in". That fstab
# line is a manual, machine-local setup step (not part of this repo), so a
# freshly cloned checkout on a machine that never had it configured (or
# whose data disk isn't at /ssd) must skip this instead of failing outright.
if awk '$2 == "/ssd" { found=1 } END { exit !found }' /etc/fstab 2>/dev/null; then
    if ! mount | grep -q " /ssd "; then
        echo "  (this /ssd step is deprecated and will be removed in 5.0.0: let /etc/fstab mount the disk at boot)"
        echo "SSD not mounted, mounting..."
        sudo mount /ssd
        echo "SSD mounted"
    else
        echo "SSD already mounted"
    fi
else
    echo "No /ssd entry in /etc/fstab - this machine doesn't use a dedicated SSD mount, skipping"
fi

echo "=== [2/4] Verifying Docker can see its images ==="
# On a machine whose Docker data-root and containerd root are on that mounted disk (Thor's were, on /ssd,
# until 2026-11-12), a service that started before the disk finished mounting at boot initializes
# against an empty directory and never picks up the real data underneath
# once the mount lands - "SSD already mounted" above is then a false
# all-clear. Detect that directly (no images visible) rather than only
# inferring it from the mount check, and restart both to force a re-read.
if [ -z "$(docker images -q 2>/dev/null)" ]; then
    echo "Docker sees no images (it likely started before /ssd was mounted) - restarting containerd + Docker..."
    echo "  (this restart step is deprecated and will be removed in 5.0.0, with the /ssd step above)"
    sudo systemctl restart containerd
    sleep 5
    sudo systemctl restart docker
    sleep 3

    if [ -z "$(docker images -q 2>/dev/null)" ]; then
        echo "ERROR: Docker still sees no images after restarting containerd + docker."
        echo "Check 'sudo journalctl -u containerd -u docker' for details."
        exit 1
    fi
    echo "Docker images visible after restart"
else
    echo "Docker images visible, skipping restart"
fi

echo "=== [3/4] Verifying Docker image exists ==="
# The code is volume-mounted, so the image only brings the runtime. edge_agent_jp7:latest is the
# Thor/Orin image (4.3.0: Docker Hub ispsae/nano_llm:4.3.0-jp7, vLLM 0.35 development build + torch 2.14,
# sm_87 + sm_110): the same tag on both machines.
IMAGE_TAG="edge_agent_jp7:latest"
CONTAINER_NAME="edge_agent_run"
# EDGE_AGENT_IMAGE=<repo:tag> runs another image with the same settings (e.g. one being verified)
IMAGE_TAG="${EDGE_AGENT_IMAGE:-$IMAGE_TAG}"
if ! docker images --format '{{.Repository}}:{{.Tag}}' | grep -qx "$IMAGE_TAG"; then
    echo "ERROR: could not find the $IMAGE_TAG image! The SSD mount or Docker restart may have failed."
    exit 1
fi
echo "Image verified OK: $IMAGE_TAG"

echo "=== [4/4] Starting Edge Agent Container ==="
# Only one Edge Agent container can run at a time: they share the GPU memory and the cameras
# (a camera can be opened by one process only). Stop any other running one first.
for other in $(docker ps --format '{{.Names}}' | grep '^edge_agent_run' | grep -vx "$CONTAINER_NAME" || true); do
    echo "Stopping $other (only one Edge Agent container can use the GPU / cameras)"
    docker stop "$other" >/dev/null
done
docker rm -f "$CONTAINER_NAME" 2>/dev/null || true

# The Thor image bakes in OPENBLAS_CORETYPE=NEOVERSEV2, which makes OpenBLAS use SVE; Orin's
# Cortex-A78AE has no SVE, so `import numpy` dies with "Illegal instruction" there. Passing NEOVERSEN1
# here keeps any image working on Orin.
# Thor keeps the image's setting.
CPU_ARGS=()
if ! grep -qw sve /proc/cpuinfo; then
    echo "CPU has no SVE (Orin) - running OpenBLAS with OPENBLAS_CORETYPE=NEOVERSEN1"
    CPU_ARGS=(--env OPENBLAS_CORETYPE=NEOVERSEN1)
fi

# EDGE_AGENT_LOAD=<preset>: container_start.sh loads it when Studio starts (also after docker restart).
LOAD_ARGS=()
[ -n "$EDGE_AGENT_LOAD" ] && LOAD_ARGS=(--env EDGE_AGENT_LOAD="$EDGE_AGENT_LOAD")

# How many days event clips, metrics and logs are kept (nano_llm/retention.py); 0 keeps everything.
KEEP_ARGS=()
for name in EDGE_AGENT_KEEP_EVENTS_DAYS EDGE_AGENT_KEEP_METRICS_DAYS EDGE_AGENT_KEEP_LOGS_DAYS; do
    if [ -n "${!name}" ]; then KEEP_ARGS+=(--env "$name=${!name}"); fi
done

# This machine's own HTTPS certificate (server.cert.pem / server.key.pem in certs/), made on the first start.
# (Images before 4.3.0 also carried one, whose private key every copy of the public image shared.)
CERT_DIR="${EDGE_AGENT_CERT_DIR:-$SCRIPT_DIR/certs}"
# For a data/ on a slow disk, models copied to a faster one (2026-11-08: a USB SSD read 416 MB/s, Thor's
# NVMe 784 MB/s; Thor's data/ has been on the NVMe since 2026-11-12): each
# EDGE_AGENT_FAST_MODELS/models--<org>--<name> (a whole HuggingFace cache
# entry, copied with cp -a) is mounted over data/'s copy. No folder or nothing in it: nothing changes.
FAST_MODELS=${EDGE_AGENT_FAST_MODELS:-$HOME/edge-agent-models}
FAST_ARGS=()
for d in "$FAST_MODELS"/models--*; do
    [ -d "$d" ] && FAST_ARGS+=(-v "$d:/data/models/huggingface/$(basename "$d"):ro")
done
if [ ${#FAST_ARGS[@]} -gt 0 ]; then
    echo "  models from the internal disk: $(( ${#FAST_ARGS[@]} / 2 )) ($FAST_MODELS)"
    echo "  $FAST_MODELS (EDGE_AGENT_FAST_MODELS) is deprecated and will be removed in 5.0.0: keep data/ on the fast disk instead"
fi

# 4.0.2: on the first start this machine makes its own self-signed certificate (kept for later starts, so
# the browser keeps its exception). 4.3.0: the image no longer carries a fallback certificate (its key was the
# same on every public install): without openssl here, the image's openssl makes it; if both fail, stop.
if [ ! -f "$CERT_DIR/server.cert.pem" ] || [ ! -f "$CERT_DIR/server.key.pem" ]; then
    CERT_SAN="DNS:localhost,IP:127.0.0.1"
    [[ "$(hostname)" =~ ^[A-Za-z0-9.-]+$ ]] && CERT_SAN="$CERT_SAN,DNS:$(hostname)"
    for ip in $(hostname -I 2>/dev/null); do
        [[ "$ip" =~ ^[0-9.]+$ ]] && CERT_SAN="$CERT_SAN,IP:$ip"
    done
    CERT_REQ=(req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650
              -subj "/CN=Edge Agent $(hostname)" -addext "subjectAltName=$CERT_SAN" -addext "extendedKeyUsage=serverAuth")
    CERT_MADE=""
    if ! mkdir -p "$CERT_DIR" 2>/dev/null; then
        echo "ERROR: could not create the folder $CERT_DIR for this machine's HTTPS certificate."
        echo "       Check that its parent folder exists and that $(id -un) can write there, or set"
        echo "       EDGE_AGENT_CERT_DIR to another folder, then run this script again."
        exit 1
    fi
    if (umask 077; openssl "${CERT_REQ[@]}" -keyout "$CERT_DIR/server.key.pem.tmp" \
            -out "$CERT_DIR/server.cert.pem.tmp") >/dev/null 2>&1; then
        CERT_MADE="openssl on this machine"
    elif docker run --rm --runtime runc --network none --user "$(id -u):$(id -g)" -v "$CERT_DIR:/out" \
            --entrypoint openssl "$IMAGE_TAG" "${CERT_REQ[@]}" -keyout /out/server.key.pem.tmp \
            -out /out/server.cert.pem.tmp >/dev/null 2>&1 \
            && [ -f "$CERT_DIR/server.key.pem.tmp" ] && [ -f "$CERT_DIR/server.cert.pem.tmp" ]; then
        CERT_MADE="openssl in the image"
    fi
    if [ -n "$CERT_MADE" ]; then
        chmod 600 "$CERT_DIR/server.key.pem.tmp"
        mv "$CERT_DIR/server.key.pem.tmp" "$CERT_DIR/server.key.pem"
        mv "$CERT_DIR/server.cert.pem.tmp" "$CERT_DIR/server.cert.pem"
        echo "  created this machine's HTTPS certificate ($CERT_MADE): $CERT_DIR"
    else
        rm -f "$CERT_DIR/server.key.pem.tmp" "$CERT_DIR/server.cert.pem.tmp" 2>/dev/null
        echo "ERROR: could not create an HTTPS certificate in $CERT_DIR: openssl failed on this machine and in the"
        echo "       $IMAGE_TAG image. Install it (sudo apt install openssl) and run this script again."
        exit 1
    fi
fi

CERT_ARGS=()
if [ -f "$CERT_DIR/server.cert.pem" ] && [ -f "$CERT_DIR/server.key.pem" ]; then
    CERT_ARGS=(-v "$CERT_DIR:/etc/edge_agent_certs:ro"
               --env SSL_CERT=/etc/edge_agent_certs/server.cert.pem --env SSL_KEY=/etc/edge_agent_certs/server.key.pem)
fi

# The data package extracts into $(pwd)/data, wherever README step 4 was run (2026-12-03: one went to
# ~/data, so tracking downloaded its weights over a slow network and never loaded). Warn only when a
# package is found elsewhere: data/ built by hand has no DATA_MANIFEST.txt and must not warn.
if [ ! -f "$SCRIPT_DIR/data/DATA_MANIFEST.txt" ]; then
    for d in "$HOME/data" "$PWD/data"; do
        if [ -f "$d/DATA_MANIFEST.txt" ] && [ "$(cd "$d" && pwd)" != "$SCRIPT_DIR/data" ]; then
            echo "  WARNING: the data package was extracted into $d, but Edge Agent reads $SCRIPT_DIR/data."
            echo "           Copy it there (existing files are kept), then delete $d yourself:"
            echo "             sudo cp -a -n $d/. $SCRIPT_DIR/data/"
            break
        fi
    done
fi

# The public release has no nanoowl/data/ (the engines are git-ignored), so on a fresh install trtexec cannot write the
# OwlV2 TensorRT engine there on first use (MIC-741 fresh install, 2026-11-20).
mkdir -p "$SCRIPT_DIR/nanoowl/data"

# Host files jetson-utils / the encoder read when they exist; a fresh JetPack 7.2.1 has neither, and
# mounting a missing path makes docker create it on the host as an empty root-owned folder.
HOST_FILE_ARGS=()
for f in /etc/enctune.conf /tmp/nv_jetson_model; do
    [ -f "$f" ] && HOST_FILE_ARGS+=(--volume "$f:$f")
done

# -v /dev:/dev: --privileged only grants the container the *device nodes that
# already existed on the host* at container-create time - a long-running
# container started before a USB camera was plugged in (or re-enumerated)
# never picks it up without a restart. This bind mount makes /dev a live view
# of the host's, so newly-appeared devices show up without recreating the
# container.
docker run \
  --runtime nvidia \
  --env NVIDIA_DRIVER_CAPABILITIES=compute,utility,graphics \
  -d --network host \
  --shm-size=8g \
  --memory=100g \
  --memory-swap=100g \
  --volume /tmp/argus_socket:/tmp/argus_socket \
  "${HOST_FILE_ARGS[@]}" \
  --volume /etc/nv_tegra_release:/etc/nv_tegra_release \
  --volume /var/run/dbus:/var/run/dbus \
  --volume /var/run/avahi-daemon/socket:/var/run/avahi-daemon/socket \
  --volume /var/run/docker.sock:/var/run/docker.sock \
  --volume "$SCRIPT_DIR/data:/data" \
  "${FAST_ARGS[@]}" \
  -v /etc/localtime:/etc/localtime:ro \
  -v /etc/timezone:/etc/timezone:ro \
  --device /dev/snd \
  -e DISPLAY=:0 \
  -v /tmp/.X11-unix/:/tmp/.X11-unix \
  --device /dev/bus/usb \
  -v /dev:/dev \
  --name "$CONTAINER_NAME" \
  "${CPU_ARGS[@]}" \
  "${HF_ARGS[@]}" \
  "${LOAD_ARGS[@]}" \
  "${KEEP_ARGS[@]}" \
  "${CERT_ARGS[@]}" \
  --env EDGE_AGENT_VLLM_LOAD_WATCHDOG_SEC=1800 \
  --env PYTHONUTF8=1 \
  --env VLLM_NO_USAGE_STATS=1 --env DO_NOT_TRACK=1 --env ORT_DISABLE_TELEMETRY=1 --env HF_HUB_DISABLE_TELEMETRY=1 \
  --env YOLO_OFFLINE=1 \
  --env USE_HUB_KERNELS=NO \
  --env HF_HUB_DISABLE_PROGRESS_BARS=1 \
  --privileged \
  --ulimit core=0 \
  -v /etc/machine-id:/etc/machine-id \
  -v /:/dummy_root:ro \
  -v "$SCRIPT_DIR:/opt/NanoLLM" \
  -v "$SCRIPT_DIR/data/flashinfer_cache/flashinfer:/root/.cache/flashinfer" \
  -v "$SCRIPT_DIR/data/vllm_cache:/root/.cache/vllm" \
  "$IMAGE_TAG" \
  bash /opt/NanoLLM/container_start.sh


echo ""
echo "=========================================="
echo "  Edge Agent started successfully!"
echo "  Wait about 20 seconds, then open your browser at"
echo "  https://$(hostname -I | awk '{print $1}'):8050"
echo "  (if port 8050 was still taken, the log says \"using 8052\": use :8052)"
echo "=========================================="
echo ""
echo "View logs: docker logs -f $CONTAINER_NAME"
