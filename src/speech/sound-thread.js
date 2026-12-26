// The thread of soundThread() in model.js.
import { parentPort, workerData } from 'node:worker_threads';
import { openSound } from './model.js';

const make = await openSound(workerData);
let work = Promise.resolve();
parentPort.on('message', (message) => {
  work = work.then(() => make(message)).then((sound) => parentPort.postMessage(sound, [sound.buffer]), (error) => parentPort.postMessage({ problem: error.message }));
});
parentPort.postMessage('ready');
