// MoYu WCU (WeiLong V10/V11 AI) support, via smartcube-web-bluetooth (MIT).
// Presents the connection the way the GAN adapter does.
import { connectSmartCube, cubeTimestampLinearFit } from 'smartcube-web-bluetooth';

export { cubeTimestampLinearFit };
export const UNSUPPORTED_CUBE = 'Only the MoYu 3Ã—3 AI cube is supported by this button';

export async function adaptMoyuCube(cube) {
  // The driver also opens MoYu's 2Ã—2 (WCU_MY2â€¦), which the timer cannot score.
  if (cube.protocol.id !== 'moyu32' || !cube.deviceName.startsWith('WCU_MY3')) {
    await cube.disconnect();
    throw new Error(UNSUPPORTED_CUBE);
  }
  return {
    deviceName: 'MoYu WeiLong AI',
    canReset: false,
    events$: { subscribe(listener) {
      return cube.events$.subscribe(({ deviceName, deviceId, deviceMAC, mac, macAddress, ...event }) => {
        if (event.type === 'HARDWARE') {
          const version = v => /^\d+(?:\.\d+){0,3}$/.test(v) ? v : undefined;
          listener({ type:'HARDWARE', hardwareName:'WCU_MY32',
            softwareVersion:version(event.softwareVersion),
            hardwareVersion:version(event.hardwareVersion),
            gyroSupported:event.gyroSupported === true });
        } else listener(event);
      });
    } },
    sendCubeCommand: command => cube.sendCommand(command),
    disconnect: () => cube.disconnect(),
  };
}

export async function connectCube(macAddressProvider) {
  // No await before this call: requestDevice needs the click activation.
  return adaptMoyuCube(await connectSmartCube({ macAddressProvider, enableAddressSearch: false }));
}
