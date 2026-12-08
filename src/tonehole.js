export const openToneholeRadiation = 0.6133;

export function toneholeInnerCorrection(radius, boreRadius) {
 const ratio = radius / boreRadius;
 // Nederveen et al. (1998), as given by Lefebvre and Scavone (2012), Eq. 12.
 // https://doi.org/10.1121/1.3685481
 return radius * (0.82 - 1.4 * ratio ** 2 + 0.75 * ratio ** 2.7);
}
