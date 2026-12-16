import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptMoyuCube, UNSUPPORTED_CUBE } from '../vendor/moyu/moyu.js';
import { smartCubeInfo } from './smart-cube-core.js';

const fake = (deviceName, id = 'moyu32') => {
  const calls = [];
  return { calls, deviceName, protocol: { id }, events$: {},
    sendCommand: async command => calls.push(command.type),
    disconnect: async () => calls.push('disconnect') };
};

test('MoYu 3x3 connection is adapted to the controller interface', async () => {
  const cube = fake('WCU_MY32_TEST');
  const connection = await adaptMoyuCube(cube);
  assert.equal(connection.canReset, false);
  assert.equal(connection.events$, cube.events$);
  await connection.sendCubeCommand({ type: 'REQUEST_FACELETS' });
  await connection.disconnect();
  assert.deepEqual(cube.calls, ['REQUEST_FACELETS', 'disconnect']);
});

test('other brands and the MoYu 2x2 are disconnected and refused', async () => {
  for (const cube of [fake('GANi4_TEST', 'gan'), fake('WCU_MY22_TEST')]) {
    await assert.rejects(adaptMoyuCube(cube), { message: UNSUPPORTED_CUBE });
    assert.deepEqual(cube.calls, ['disconnect']);
  }
});

test('MoYu cubes get a readable name', () => {
  assert.equal(smartCubeInfo({ hardwareName: 'WCU_MY32' }).name, 'MoYu WeiLong AI');
});
