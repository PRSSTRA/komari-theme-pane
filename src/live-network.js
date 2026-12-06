export function liveNetworkWindowSize(width) {
  return Math.max(18, Math.ceil((width + 2.5) / 8) + 1);
}

function calcRateCeiling(peak) {
  if (peak < 1) {
    const kbPeak = Math.max(10, peak * 1024);
    const kbStep = kbPeak >= 500 ? 200 : kbPeak >= 200 ? 100 : kbPeak >= 80 ? 50 : kbPeak >= 20 ? 20 : 10;
    return (Math.ceil((kbPeak * 1.15) / kbStep) * kbStep) / 1024;
  }
  const rawMax = Math.max(2, peak);
  const step = rawMax >= 800 ? 200 : rawMax >= 400 ? 100 : rawMax >= 200 ? 50 : rawMax >= 80 ? 20 : rawMax >= 30 ? 10 : rawMax >= 10 ? 5 : 2;
  return Math.ceil((rawMax * 1.15) / step) * step;
}

export function sampleLiveNetworkWindow(frames, windowFrames, plotCols, nodeId = null) {
  const count = Math.min(windowFrames, frames.length);
  const first = frames.length - count;
  // The observed frames occupy the trailing slots of the full window, even
  // before it fills. Keep a one-to-one mapping if no compression is needed.
  const visibleCols = Math.min(plotCols, windowFrames);
  const firstCol = plotCols - visibleCols;
  const upSamples = Array(plotCols).fill(null);
  const downSamples = Array(plotCols).fill(null);
  const upTimes = Array(plotCols).fill("");
  const downTimes = Array(plotCols).fill("");
  const columnScale = windowFrames > 1 ? (visibleCols - 1) / (windowFrames - 1) : 0;
  const firstSlot = windowFrames - count;
  let upPeak = 0;
  let downPeak = 0;
  for (let offset = 0; offset < count; offset++) {
    const frame = frames[first + offset];
    const rates = nodeId === null ? frame : frame.byNode.get(nodeId);
    const up = rates?.up ?? null;
    const down = rates?.down ?? null;
    const col = firstCol + Math.round((firstSlot + offset) * columnScale);
    // Ties use the newer reading; a missing sample never displaces a real zero.
    if (Number.isFinite(up) && (upSamples[col] === null || up >= upSamples[col])) {
      upSamples[col] = up;
      upTimes[col] = frame.time;
      upPeak = Math.max(upPeak, up);
    }
    if (Number.isFinite(down) && (downSamples[col] === null || down >= downSamples[col])) {
      downSamples[col] = down;
      downTimes[col] = frame.time;
      downPeak = Math.max(downPeak, down);
    }
  }
  return {
    upSamples, downSamples, upTimes, downTimes,
    upMax: calcRateCeiling(upPeak),
    downMax: calcRateCeiling(downPeak),
    startLabel: count > 1 ? frames[first].time : "",
    endLabel: frames.at(-1)?.time ?? "",
  };
}
