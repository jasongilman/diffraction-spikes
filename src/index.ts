/**
 * Entry point: defines <spike-telescope> (once) and re-exports the public API.
 */
import { SpikeTelescope } from './element/SpikeTelescope';

export { SpikeTelescope };
export type { ConfigChangeDetail } from './element/SpikeTelescope';
export type * from './config/types';
export { PRESETS, PRESET_IDS, getPreset } from './config/presets';
export { computePsf } from './physics/psf';
export { expectedSpikeCount, distinctDirections, spikeAngles } from './physics/spikes';

export const TAG_NAME = 'spike-telescope';

if (typeof customElements !== 'undefined' && !customElements.get(TAG_NAME)) {
  customElements.define(TAG_NAME, SpikeTelescope);
}
