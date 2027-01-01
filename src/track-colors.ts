/** Tracks take these in turn */
export const TRACK_COLORS = ["#e65931", "#cc8915", "#32a280", "#528aca", "#9168ca", "#d1658c"]
export const trackColor = (index: number) => TRACK_COLORS[index % TRACK_COLORS.length]
