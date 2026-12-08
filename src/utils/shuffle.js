const crypto = require("crypto");

/** Shuffles an array in place and returns it. */
function shuffle(arr, rand = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** A random-looking order of 0..n-1 that is always the same for the same seed. */
function seededOrder(n, seed) {
  const h = crypto.createHash("sha256").update(String(seed)).digest();
  let a = h.readUInt32LE(0) || 1;
  const rand = () => {
    // mulberry32
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return shuffle([...Array(n).keys()], rand);
}

module.exports = shuffle;
module.exports.seededOrder = seededOrder;
