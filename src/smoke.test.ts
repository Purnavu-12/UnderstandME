import { describe, expect, it } from 'vitest';

describe('M0 test harness smoke test', () => {
  it('runs Vitest on the active Node runtime', () => {
    expect(process.versions.node).toMatch(/^\d+\.\d+\.\d+/);
    const [major, minor] = process.versions.node.split('.').map(Number);
    expect(major > 22 || (major === 22 && minor >= 13)).toBe(true);
  });
});
