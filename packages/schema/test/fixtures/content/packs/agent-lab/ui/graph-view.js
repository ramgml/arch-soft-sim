// Fixture copy of the § 12 worked example's UI ESM chunk (engine § 9) — the
// fixture pack.yaml declares `provides.visualizers: [ui/graph-view.js]`, so the
// chunk must ship with the pack (§ 8: a declared visualizer without its file
// rejects the pack).
export default {
  id: 'graph-view',
  mount(host) {
    host.textContent = 'graph-view';
    return {};
  },
};
