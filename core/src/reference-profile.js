import {coreMessage} from './messages.js';
import {physicalCalibrationDefaults} from './physical-calibration.js';

// Effective load fitted jointly to six successive fingerings on one print.
// This equivalent air volume includes uncertainty in the bend and head model.
// It is not the geometric chamber volume or a material constant for polyethylene.
export const referenceHz = Object.freeze([60.932,65.814,71.687,83.495,90.468,93.662]);

export const referenceProfile = {
 get name() { return coreMessage('calibration.referenceName'); },
 calibration: {...physicalCalibrationDefaults, complianceMl:53.7,sealBias:.21,filmDamping:2.2,emissionBalance:.55,contactResponse:2.5,modalRadiation:1}
};

// Use thin film as the starting material. The fitted air load belongs only
// to the measured instrument and would bias pitch on unrelated designs.
export const startingCalibration = Object.freeze({...referenceProfile.calibration, complianceMl:0});

// One shared fit across the same six fingerings, at measured and predicted
// pitch. Preserve the original as the default and leave its inlet load intact.
export const balancedProfile = {
 get name() { return coreMessage('calibration.balancedName'); },
 calibration: {...referenceProfile.calibration,sealBias:.22,contactResponse:2.6,emissionBalance:.65}
};
