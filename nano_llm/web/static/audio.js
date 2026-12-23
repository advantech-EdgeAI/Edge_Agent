/*
 * handles audio input/output device streaming
 * websocket.js should be included also
 */
var audioContext;       // AudioContext
var audioInputTrack;    // MediaStreamTrack
var audioInputDevice;   // MediaStream
var audioInputStream;   // MediaStreamAudioSourceNode
var audioInputCapture;  // AudioWorkletNode
var audioOutputWorker;  // AudioWorkletNode
var audioOutputMuted = false;
var remoteCameraVideo;  // hidden <video> that plays the camera's MediaStream
var remoteCameraCanvas; // hidden <canvas> that grabs still frames
var remoteCameraCaptureInterval; // setInterval id of the periodic frame send (while the camera streams, so AutoPrompt_ICL always gets a current frame)
var videoInputDeviceId;   // camera deviceId chosen in the Video settings (undefined = the browser's default)
var videoInputEnabled = false; // state of the camera button (a privacy switch: off until the user turns it on)
var webVideoInPluginCount = 0; // how many WebVideoIn plugins are on the graph, kept by grid.js addPlugin()/removePlugins()

function checkMediaDevices() {
  return (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !navigator.mediaDevices.enumerateDevices) ? false : true;
}

function enumerateAudioDevices() {
	var selectInput = document.getElementById('audio-input-select');
	var selectOutput = document.getElementById('audio-output-select');
	
	if( !checkMediaDevices() ) {
		selectInput.add(new Option('use HTTPS to enable browser audio'));
		selectOutput.add(new Option('use HTTPS to enable browser audio'));
		return;
	}
	
	navigator.mediaDevices.getUserMedia({audio: true, video: false}).then((stream) => { // get permission from user
		navigator.mediaDevices.enumerateDevices().then((devices) => {
			stream.getTracks().forEach(track => track.stop()); // close the device opened to get permissions
			devices.forEach((device) => {
				console.log(`Browser media device:  ${device.kind}  label=${device.label}  id=${device.deviceId}`);
				
				if( device.kind == 'audioinput' )
					selectInput.add(new Option(device.label, device.deviceId));
				else if( device.kind == 'audiooutput' )
					selectOutput.add(new Option(device.label, device.deviceId));
			});
			
			if( selectInput.options.length == 0 )
				selectInput.add(new Option('browser has no audio inputs available'));

			if( selectOutput.options.length == 0 )
				selectOutput.add(new Option('browser has no audio outputs available'));
		});
	}).catch(reportError);
}

function enumerateVideoDevices() {
	var selectInput = document.getElementById('video-input-select');

	if( !checkMediaDevices() ) {
		selectInput.add(new Option('use HTTPS to enable browser video'));
		return;
	}

	// Same as enumerateAudioDevices(): ask for permission once, list the devices, and let the browser
	// remember that this origin may use the camera (so ensureRemoteCameraOpen() does not prompt again).
	// The stream is not kept: the camera really opens when a WebVideoIn plugin exists and the switch is on,
	// see updateRemoteCameraState(), not when the page loads.
	navigator.mediaDevices.getUserMedia({ audio: false, video: true }).then((stream) => {
		navigator.mediaDevices.enumerateDevices().then((devices) => {
			stream.getTracks().forEach(track => track.stop()); // close the device opened to get permissions
			devices.forEach((device) => {
				if( device.kind == 'videoinput' )
					selectInput.add(new Option(device.label, device.deviceId));
			});

			if( selectInput.options.length == 0 )
				selectInput.add(new Option('browser has no video inputs available'));
		});
	}).catch(reportError);
}

function onVideoInputDeviceChange() {
	videoInputDeviceId = document.getElementById('video-input-select').value;
	// if the camera is streaming now, a new device takes effect at once (releaseRemoteCamera() + open again)
	if( videoInputEnabled && webVideoInPluginCount > 0 ) {
		releaseRemoteCamera();
		updateRemoteCameraState();
	}
}

function openAudioDevices(inputDeviceId, outputDeviceId) {
	if( !checkMediaDevices() ) {
		console.error('getUserMedia() unavailable -- use HTTPS to enable browser audio');
		return;
	}
	
	if( inputDeviceId == undefined )
		inputDeviceId = document.getElementById('audio-input-select').value;
	
	if( outputDeviceId == undefined )
		outputDeviceId = document.getElementById('audio-output-select').value;
	
	const constraints = {
		video: false,
		audio: {
			deviceId: inputDeviceId
		},
	};
	
	navigator.mediaDevices.getUserMedia(constraints).then((stream) => {
		console.log('Opened audio input device %s', inputDeviceId);

    audioInputDevice = stream;
		audioInputTrack = stream.getAudioTracks()[0];
	  audioSettings = audioInputTrack.getSettings();
		
		audioInputTrack.enabled = false;  // mute the mic by default
		
		console.log(audioInputTrack);
		console.log(audioSettings);
		
		options = {
			'sampleRate': audioSettings.sampleRate,
			'sinkId': outputDeviceId,
		};
		
		audioContext = new AudioContext(options);
		audioInputStream = audioContext.createMediaStreamSource(audioInputDevice);
		audioContext.audioWorklet.addModule("/static/audioWorkers.js").then(() => {
			audioInputCapture = new AudioWorkletNode(audioContext, "AudioCaptureProcessor");
			audioOutputWorker = new AudioWorkletNode(audioContext, "AudioOutputProcessor");
			audioInputStream.connect(audioInputCapture).connect(audioOutputWorker).connect(audioContext.destination);
			audioInputCapture.port.onmessage = onAudioInputCapture;
		});
	}).catch(reportError);
}

function onAudioInputCapture(event) {

	if( audioInputTrack.enabled )  // unmuted
		sendWebsocket(event.data, type=MESSAGE_AUDIO);  // event.data is a Uint16Array
}

function onAudioOutput(samples) {
	if( audioOutputWorker != undefined && !audioOutputMuted ) {
		int16Array = new Int16Array(samples);
		audioOutputWorker.port.postMessage(int16Array, [int16Array.buffer]);
	}
}

function ensureRemoteCameraOpen(onReady) {
	// Reuse only if the cached element is still actually attached AND its stream is still
	// live - a server-triggered plugin-graph resync (removePlugins()/addPlugins(), which
	// happens without a full page navigation) can call widgetEl.remove() on the very
	// <video data-role="web-video-in"> element remoteCameraVideo points at, and/or the
	// browser can revoke camera access out from under an already-open stream. Either way
	// the plain truthy check below used to treat that as "still open" and skip re-acquiring
	// permission/a stream entirely - silently leaving no visible preview and no camera
	// frames ever captured again, with no error surfaced anywhere.
	const trackLive = remoteCameraVideo && remoteCameraVideo.srcObject &&
		remoteCameraVideo.srcObject.getVideoTracks().some(t => t.readyState === 'live');
	if( remoteCameraVideo && document.body.contains(remoteCameraVideo) && trackLive ) {
		if( onReady )
			onReady();
		return;  // already open, and its DOM element and video track are still alive: do not ask for permission again
	}
	remoteCameraVideo = null;  // stale (detached element and/or dead track) - discard, reacquire below
	const constraints = { audio: false, video: videoInputDeviceId ? { deviceId: { exact: videoInputDeviceId } } : true };
	navigator.mediaDevices.getUserMedia(constraints).then((stream) => {
		// Prefer the WebVideoIn panel's <video> (the same element is the preview and the source of
		// captureAndSendCameraFrame() below); without one (the loaded preset has no WebVideoIn plugin)
		// create the hidden, detached video element as before.
		const widgetVideo = document.querySelector('video[data-role="web-video-in"]');
		remoteCameraVideo = widgetVideo || document.createElement('video');
		remoteCameraVideo.srcObject = stream;
		remoteCameraCanvas = document.createElement('canvas');
		if( onReady ) {
			remoteCameraVideo.onloadedmetadata = () => {  // fires once the first frame is decoded, so videoWidth has a value
				if( widgetVideo ) {
					// the panel's video starts hidden; show it (and hide the status text) once a frame is ready
					widgetVideo.style.display = 'block';
					const statusEl = document.getElementById(widgetVideo.id.replace(/_video$/, '_status'));
					if( statusEl )
						statusEl.style.display = 'none';
				}
				onReady();
			};
		}

		remoteCameraVideo.muted = true;  // the stream has no audio track; muting only keeps autoplay policies from blocking it
		remoteCameraVideo.playsInline = true;  // inline playback on mobile browsers instead of full screen

		remoteCameraVideo.play();
	}).catch(reportError);
}

function captureAndSendCameraFrame() {
	if( !remoteCameraVideo || !remoteCameraVideo.videoWidth )
		return;  // the camera is not open yet, or its first frame has not arrived
	remoteCameraCanvas.width = remoteCameraVideo.videoWidth;
	remoteCameraCanvas.height = remoteCameraVideo.videoHeight;
	remoteCameraCanvas.getContext('2d').drawImage(remoteCameraVideo, 0, 0);
	remoteCameraCanvas.toBlob((blob) => {
		blob.arrayBuffer().then((buffer) => {
			sendWebsocket(buffer, type=MESSAGE_IMAGE, metadata='jpg');
		});
	}, 'image/jpeg', 0.85);
}

// Stop the periodic frame send, close the track, and put the panel back to its idle state. Whether the camera
// opens again is updateRemoteCameraState()'s decision; this only releases it.
function releaseRemoteCamera() {
	if( remoteCameraCaptureInterval ) {
		clearInterval(remoteCameraCaptureInterval);
		remoteCameraCaptureInterval = undefined;
	}
	if( remoteCameraVideo ) {
		if( remoteCameraVideo.srcObject ) {
			remoteCameraVideo.srcObject.getTracks().forEach(track => track.stop());
			remoteCameraVideo.srcObject = null;
		}
		// The WebVideoIn panel's <video> (id "..._video"): hide the picture and show the status text again;
		// the detached hidden element (no id) needs nothing, it was never visible.
		if( remoteCameraVideo.id && remoteCameraVideo.id.endsWith('_video') ) {
			remoteCameraVideo.style.display = 'none';
			const statusEl = document.getElementById(remoteCameraVideo.id.replace(/_video$/, '_status'));
			if( statusEl ) {
				statusEl.textContent = 'Camera off';
				statusEl.style.display = 'flex';
			}
		}
	}
	remoteCameraVideo = null;
}

function startRemoteCameraStreaming() {
	ensureRemoteCameraOpen(() => {
		captureAndSendCameraFrame();
		if( !remoteCameraCaptureInterval )
			remoteCameraCaptureInterval = setInterval(captureAndSendCameraFrame, 1000);
	});
}

// The one place that decides whether the camera streams: a WebVideoIn node is on the graph
// and the camera switch is on. Both sources of change (grid.js plugin add/remove,
// toggleVideoInput()) call this instead of deciding on their own.
function updateRemoteCameraState() {
	if( webVideoInPluginCount > 0 && videoInputEnabled )
		startRemoteCameraStreaming();
	else
		releaseRemoteCamera();
}

// Called by grid.js addPlugin()/removePlugins() with the number of WebVideoIn plugins on the graph.
function setWebVideoInCount(count) {
	webVideoInPluginCount = count;
	updateRemoteCameraState();
}

function toggleVideoInput() {
	var button = document.getElementById('video-input-mute');
	videoInputEnabled = !videoInputEnabled;
	console.log(`toggleVideoInput(${videoInputEnabled})`);
	if( videoInputEnabled )
		button.classList.replace('bi-camera-video-off-fill', 'bi-camera-video-fill');
	else
		button.classList.replace('bi-camera-video-fill', 'bi-camera-video-off-fill');
	updateRemoteCameraState();
}

function muteAudioInput() {
	var button = document.getElementById('audio-input-mute');
	const muted = button.classList.contains('bi-mic-fill');
	console.log(`muteAudioInput(${muted})`);
	if( muted )
		button.classList.replace('bi-mic-fill', 'bi-mic-mute-fill');
	else
		button.classList.replace('bi-mic-mute-fill', 'bi-mic-fill');
	if( audioInputTrack != undefined )
		audioInputTrack.enabled = !muted;
}

function muteAudioOutput() {  
	var button = document.getElementById('audio-output-mute');
	const muted = button.classList.contains('bi-volume-up-fill');
	console.log(`muteAudioOutput(${muted})`);
	if( muted )
		button.classList.replace('bi-volume-up-fill', 'bi-volume-mute-fill');
	else
		button.classList.replace('bi-volume-mute-fill', 'bi-volume-up-fill');
	audioOutputMuted = muted;
}
