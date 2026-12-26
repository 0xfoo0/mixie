// Image file -> the filter's input: decode (createImageBitmap, EXIF orientation honoured) at full size, refuse absurd sizes, then
// PM.gf.downsample. The only code in the filter tool that decodes images.
// loadFile(file) resolves to { data (Uint8ClampedArray RGBA), width, height, sourceWidth, sourceHeight, scaled }.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  async function decode(file) {
    if (typeof createImageBitmap === 'function') {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { /* older browsers: option or type not supported */ }
      try { return await createImageBitmap(file); } catch (e) { /* fall through to <img> */ }
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally { URL.revokeObjectURL(url); }
  }

  async function loadFile(file, opts) {
    const o = Object.assign({}, gf.config, opts || {});
    if (!file) throw new Error('Choose an image file first.');
    let bmp;
    try { bmp = await decode(file); } catch (e) { throw new Error('This file could not be read as an image.'); }
    const w = bmp.width, h = bmp.height;
    if (!w || !h) throw new Error('This image is empty.');
    if (w * h > o.maxSourcePixels) {
      if (bmp.close) bmp.close();
      throw new Error('This image is too large (' + w + ' x ' + h + ', limit ' + Math.round(o.maxSourcePixels / 1e6) + ' million pixels).');
    }
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const full = ctx.getImageData(0, 0, w, h);
    canvas.width = canvas.height = 0; // free the full-size backing store
    const r = gf.downsample.resample(full, o.maxWidth, o.maxHeight, { linear: o.downsampleLinear });
    return { data: r.data, width: r.width, height: r.height, sourceWidth: w, sourceHeight: h, scaled: r.scaled };
  }

  gf.imageio = { loadFile };
})();
