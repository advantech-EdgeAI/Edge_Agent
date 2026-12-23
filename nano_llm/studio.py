# -*- coding: utf-8 -*-
"""Studio entry point: `python3 -m nano_llm.studio [flags]` (container_start.sh).

Run without --no-child it is the supervisor (nano_llm/recovery.py): it starts the Studio child with
`--no-child` and the same flags, watches it and restarts it with the last loaded preset. The supervisor imports
nothing heavy - DynamicAgent and ArgParser pull in torch, CUDA and jetson_utils (1.17 GB in PID 1 before the
code audit of 2026-12-21) - and reads only --web-port and --load itself; every other flag goes to the child as given.
"""
import argparse
import os
import subprocess
import sys
import threading
from datetime import datetime, timedelta, timezone

LOG_DIR = "/opt/NanoLLM/logs"
# Headless Docker: MESA/DRI must not try to open a display. libdrm_amdgpu.so.1 on Jetson has an undefined symbol
# (drmCloseBufferHandle) that crashes GStreamer GL plugins, and on Jetson with 13b+CLIP MESA's DRI scanning used up
# glibc TLS slots. The supervisor passes these to the child's environment, so they are set before the child loads
# torch, CUDA or GStreamer.
MESA_ENV = {
    'LIBGL_ALWAYS_SOFTWARE': '1',
    'MESA_LOADER_DRIVER_OVERRIDE': 'softpipe',
    'EGL_PLATFORM': 'surfaceless',
    '__EGL_VENDOR_LIBRARY_FILENAMES': '/usr/share/glvnd/egl_vendor.d/10_nvidia.json',
}


def write_to_log(log_file, message):
    """Append a line with a UTC+8 timestamp to log_file."""
    with open(log_file, "a", encoding="utf-8") as log:
        timestamp = (datetime.now(timezone.utc) + timedelta(hours=8)).strftime("%Y-%m-%d %H:%M:%S")
        log.write(f"[{timestamp}] {message}\n")


def supervisor_args(argv):
    """(web_port, load, forward) for the supervisor: the two flags it uses itself, and every other flag, unchanged,
    for the child (which parses them with the full ArgParser). --load is left out of `forward`: the supervisor
    gives each start its own preset (the last one loaded)."""
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--web-port", type=int, default=8050)
    parser.add_argument("--load", default=None)
    parser.add_argument("--no-child", action="store_true")
    known, forward = parser.parse_known_args(argv)
    return argparse.Namespace(web_port=known.web_port, load=known.load, forward=forward)


def start_child(forward, web_port, preset):
    """The Studio child: the same flags, its web port, and the preset to load."""
    cmd = [sys.executable, "-m", "nano_llm.studio", "--no-child", "--web-port", str(web_port)] + list(forward)
    if preset:
        cmd += ["--load", preset]
    env = os.environ.copy()
    for key, value in MESA_ENV.items():
        env.setdefault(key, value)
    # its own session: the supervisor then ends whatever it leaves running (recovery.end_leftovers)
    return subprocess.Popen(cmd, stdout=sys.stdout, stderr=sys.stderr, env=env, start_new_session=True)


def run_child(argv):
    """The Studio process itself (--no-child)."""
    for key, value in MESA_ENV.items():      # also when started by hand with --no-child
        os.environ.setdefault(key, value)
    from nano_llm.agents import DynamicAgent
    from nano_llm.utils import ArgParser

    parser = ArgParser(extras=['web', 'log'])
    parser.add_argument("--load", type=str, default=None, help="load an agent from .json or .yaml")
    # dest='preset_dir' so it reaches DynamicAgent.__init__(preset_dir=...); argparse would otherwise produce
    # "agent_dir", which DynamicAgent silently ignored. The default is DynamicAgent's own.
    parser.add_argument("--agent-dir", dest="preset_dir", type=str, default="/opt/NanoLLM/presets", help="change the agent load/save directory")
    parser.add_argument("--index", "--page", type=str, default="studio.html", help="the filename of the site's index html page (should have static/ and template/)")
    parser.add_argument("--root", type=str, default=None, help="the root directory for serving site files")
    parser.add_argument("--no-child", action="store_true", help="run Studio in this process, without the supervisor")
    parser.add_argument("-o", "--offline", action="store_true", help="Run in offline mode (make sure all models have been successfully downloaded and verified while online)")
    args = parser.parse_args(args=argv)     # ArgParser.parse_args takes keywords only
    try:
        DynamicAgent(**vars(args)).run()
    except Exception as e:
        print(f"The subprocess encountered an error: {str(e)}", file=sys.stderr)
        sys.exit(1)


def run_supervisor(argv):
    """Start, watch and restart the Studio child (docs/superpowers/specs/2026-10-15-studio-self-recovery-design.md):
    no web answer, no exit after a restart request, a plugin's report, a crash. It restarts with the last loaded
    preset, and runs AI Support on request."""
    from nano_llm.recovery import AuxService, Supervisor, probe_health, sigterm_as_interrupt

    os.makedirs(LOG_DIR, exist_ok=True)
    started = (datetime.now(timezone.utc) + timedelta(hours=8)).strftime("%Y-%m-%d %H:%M:%S")
    log_file = os.path.join(LOG_DIR, f"crash_log_{started}.txt")
    args = supervisor_args(argv)

    # The offline decision was made in nano_llm/__init__.py (before huggingface_hub or transformers are imported);
    # this records it now that the log file is known.
    if os.environ.get("HF_HUB_OFFLINE") == "1":
        write_to_log(log_file, "Running in offline mode (HF_HUB_OFFLINE=1, TRANSFORMERS_OFFLINE=1).")
    write_to_log(log_file, f"Initializing program with arguments: {argv}")
    print("Run with subprocess")
    write_to_log(log_file, "Program started with subprocess.")

    def log(message):
        print(message)
        write_to_log(log_file, message)

    def start_ai_support(model):
        # AI Support (docs/superpowers/specs/2026-12-02-ai-support-assistant-design.md §2): its own session, so
        # killing Studio's process tree never takes its model down with it. Started with -c, not -m: the public
        # release compiles nano_llm to .so, and -m cannot run a compiled __main__.
        os.makedirs(LOG_DIR, exist_ok=True)
        out = open(os.path.join(LOG_DIR, f"ai_support_{datetime.now():%Y-%m-%d}.log"), "a")
        try:
            return subprocess.Popen([sys.executable, "-c", "from nano_llm.ai_support.service import run_cli; run_cli()"]
                                    + (["--model", model] if model else []),
                                    cwd="/opt/NanoLLM", stdout=out, stderr=subprocess.STDOUT, start_new_session=True)
        finally:
            out.close()           # the child keeps its own copy of the descriptor

    supervisor = Supervisor(start_child=lambda preset: start_child(args.forward, args.web_port, preset),
                            probe=lambda: probe_health(args.web_port), log=log,
                            aux=AuxService(start_ai_support, log))

    def clean_old_files():   # once per container start (nano_llm/retention.py, 2026-11-08)
        try:
            from nano_llm import retention
            removed = retention.clean()
            if any(removed.values()):
                log(f"retention: deleted old files {removed} (periods: EDGE_AGENT_KEEP_*_DAYS)")
        except Exception as e:
            log(f"retention: skipped ({e})")
    threading.Thread(target=clean_old_files, daemon=True, name="retention").start()

    sigterm_as_interrupt()
    supervisor.run(args.load)


if __name__ == "__main__":
    argv = sys.argv[1:]
    if "--no-child" in argv or "-h" in argv or "--help" in argv:
        run_child(argv)            # the full option list lives in the child's parser
    else:
        run_supervisor(argv)
