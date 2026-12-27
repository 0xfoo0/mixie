// The matching strategies the page offers (PLAN.md F14): a registry like PM.gf.metrics and PM.gf.tone. The work itself is in PM.gf.engine.filter
// (option `match`), which asks this registry whether a name is known. A mode is { name, label, note }; the page builds one checkbox per mode and
// shows one result per ticked mode next to the original. 'clip' is the current method and stays; more modes are one register() call.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const registry = {}, order = [];

  function register(mode) {
    if (!mode || typeof mode.name !== 'string' || typeof mode.label !== 'string') throw new Error('a matching mode needs a name and a label');
    if (!registry[mode.name]) order.push(mode.name);
    registry[mode.name] = mode;
    return mode;
  }
  register({ name: 'clip', label: 'Closest colour (current)', note: 'each pixel to the nearest colour the paints can mix' });
  register({ name: 'compress', label: 'Smooth compression', note: 'colour space is first warped smoothly into what the paints can mix, so neighbouring colours stay apart' });

  gf.match = {
    modes: {
      register,
      get(name) { if (!registry[name]) throw new Error('unknown matching mode "' + name + '" (known: ' + order.join(', ') + ')'); return registry[name]; },
      names: () => order.slice(),
      list: () => order.map((n) => ({ name: n, label: registry[n].label, note: registry[n].note })),
    },
  };
})();
