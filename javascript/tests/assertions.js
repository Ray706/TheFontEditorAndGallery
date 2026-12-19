/**
 * Simple Testing Assertions
 */
export const assert = {
  equal(actual, expected, msg) {
    if (actual !== expected) {
      throw new Error(`${msg || 'Assertion failed'}: expected [${expected}], but got [${actual}]`);
    }
  },
  deepEqual(actual, expected, msg) {
    const s1 = JSON.stringify(actual);
    const s2 = JSON.stringify(expected);
    if (s1 !== s2) {
      throw new Error(`${msg || 'Deep Equality failed'}: structures differ.\nExpected: ${s2}\nActual:   ${s1}`);
    }
  },
  ok(val, msg) {
    if (!val) throw new Error(`${msg || 'Assertion failed'}: expected truthy value`);
  },
  throws(fn, msg) {
    try {
      fn();
    } catch (e) {
      return;
    }
    throw new Error(`${msg || 'Assertion failed'}: expected function to throw`);
  }
};