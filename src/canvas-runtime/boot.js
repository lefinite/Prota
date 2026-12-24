/* Classic-script bootstrap: works unchanged on localhost, private static hosting and file://. */
(() => {
  if (window.__protaCanvasBooting) return;
  window.__protaCanvasBooting = true;
  const base = new URL('.', document.currentScript.src);
  const canPreload = /^https?:$/i.test(location.protocol);
  const preloadScript = (name, resourceBase = base) => {
    if (!canPreload) return;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'script';
    link.href = new URL(name, resourceBase).href;
    document.head.append(link);
  };
  const load = (name, resourceBase = base) => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL(name, resourceBase).href;
    script.onload = resolve; script.onerror = () => reject(new Error('未能加载 ' + name));
    document.head.append(script);
  });
  const loadOrderedScripts = (names, resourceBase = base) => Promise.all(names.map(name => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.async = false;
    script.src = new URL(name, resourceBase).href;
    script.onload = resolve; script.onerror = () => reject(new Error('未能加载 ' + name));
    document.head.append(script);
  })));
  const fail = error => {
    const panel = document.getElementById('canvas-startup-error') || document.getElementById('canvas-boot-error') || document.body.appendChild(document.createElement('p'));
    panel.hidden = false; panel.style.display = 'grid'; panel.setAttribute('role', 'alert');
    const detail = document.getElementById('canvas-startup-detail') || panel;
    detail.textContent = error.message + '。布局与业务画板未被修改，请重新加载。';
    document.documentElement.dataset.protaCanvasReady = 'false';
    if (parent !== window) parent.postMessage({type:'prota:canvas-startup-failed'}, location.origin === 'null' ? '*' : location.origin);
  };
  (async () => {
    if (!window.PROTA_CANVAS) throw new Error('画布文档未能加载');
    await load('runtime-manifest.js');
    const manifest = window.__protaCanvasRuntimeManifest;
    if (!manifest.documentSchemas.includes(window.PROTA_CANVAS.schemaVersion)) throw new Error('当前编辑器不兼容此画布文档版本');
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('styles.css', base).href;
    const styled = new Promise((resolve, reject) => { css.onload = resolve; css.onerror = () => reject(new Error('未能加载 styles.css')); });
    document.head.append(css);
    // Warm the script cache in parallel with styles.css without inserting or executing editor chrome yet.
    preloadScript('editor-shell.js');
    for (const name of manifest.scripts) preloadScript(name);
    // Do not insert editor chrome before its stylesheet can enforce hidden states.
    await styled;
    await load('editor-shell.js');
    await loadOrderedScripts(manifest.scripts);
    Object.assign(window.protaCanvas, {runtimeHash:manifest.runtimeHash, shellFormat:'shared-v1', documentSchema:window.PROTA_CANVAS.schemaVersion});
    const extensionNode = document.getElementById('prota-canvas-extensions');
    if (extensionNode) {
      const extensions = JSON.parse(extensionNode.textContent);
      if (extensions.version !== 1 || !Array.isArray(extensions.scripts) || !Array.isArray(extensions.styles)) throw new Error('画布业务扩展配置无效');
      const pageBase = new URL('.', location.href);
      await Promise.all(extensions.styles.map(name => new Promise((resolve, reject) => {
        const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL(name, pageBase).href;
        link.onload = resolve; link.onerror = () => reject(new Error('业务样式未能加载：' + name));
        document.head.append(link);
      })));
      if (extensions.scripts.length) {
        await loadOrderedScripts(extensions.scripts, pageBase).catch(error => {
          throw new Error('业务脚本未能加载：' + error.message.replace(/^未能加载\s*/, ''));
        });
      }
    }
    window.__protaCanvasStartupComplete();
    window.dispatchEvent(new Event('prota:canvas-ready'));
  })().catch(fail);
})();
