// Reading a QR code with the camera. Safari gives pages no QR reader, so
// jsQR decodes frames the page draws from the camera's video.

// jsQR is a universal module: loaded as an ES module in a page it installs
// itself as `jsQR` on the global object, and under Node it is CommonJS.
let reader = null;
async function jsQR() {
  if (!reader) {
    const loaded = await import('./vendor/jsQR.js');
    reader = loaded.default ?? globalThis.jsQR;
  }
  return reader;
}

// The text of the first QR code read from frame data (RGBA pixels), or null.
export async function readQr(pixels, width, height) {
  return (await jsQR())(pixels, width, height, {inversionAttempts: 'dontInvert'})?.data ?? null;
}

// Shows the camera in `video` and resolves to the text of the first QR code
// it sees. Stops the camera when it resolves, fails or `signal` aborts.
export async function scanQr(video, signal) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('This browser cannot use the camera here. Copy and paste the code instead.');
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}, audio: false});
  } catch (error) {
    throw new Error(error.name === 'NotAllowedError'
      ? 'Camera access was declined. Allow it in the browser settings, or copy and paste the code instead.'
      : 'Could not start the camera. Copy and paste the code instead.');
  }
  const stop = () => { for (const track of stream.getTracks()) track.stop(); video.srcObject = null; };
  try {
    video.srcObject = stream;
    video.muted = true;
    video.setAttribute('playsinline', '');
    await video.play();
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d', {willReadFrequently: true});
    while (!signal.aborted) {
      await new Promise(resolve => setTimeout(resolve, 120));
      if (video.readyState < 2 || !video.videoWidth) continue;
      // At most 720 pixels across: enough for a code that fills a fair part
      // of the view, and fast to decode on a phone.
      const scale = Math.min(1, 720 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = context.getImageData(0, 0, canvas.width, canvas.height);
      const text = await readQr(frame.data, frame.width, frame.height);
      if (text) return text;
    }
    throw signal.reason;
  } finally {
    stop();
  }
}
