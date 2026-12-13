export default {
  test: {
    environment: 'node',
    include: ['test/rulesLedger/revisedResolution.probe.ts'],
    setupFiles: ['./test/setup.ts'],
  },
};
