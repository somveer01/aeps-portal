import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { colors } from '../theme';

// Web: crop a picked image to a fixed shape. The frame IS what the login page will show: drag the picture to move it, use the slider
// (or the mouse wheel) to zoom. Nothing is drawn here - it only works out which part of the picture was chosen and hands that over as
// fractions of the picture ({ x, y, w, h }, 0..1); the server cuts the picture (and also refuses anything that is not the right shape).
//   file       the picked File
//   ratio      width / height of the frame
//   minWidth   the chosen part must be at least this many pixels wide (so the result stays sharp)
//   onConfirm  (crop) => void        onCancel () => void
const FRAME_W = 560;
const MAX_ZOOM = 4;

export default function ImageCropper({ file, ratio, minWidth = 0, title = 'Crop the image', confirmText = 'Crop & upload', busy = false, onConfirm, onCancel }) {
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  const frameRef = useRef(null);
  const [nat, setNat] = useState(null); // natural size of the picture
  const [zoom, setZoom] = useState(1); // 1 = the picture just covers the frame
  const [pos, setPos] = useState({ x: 0, y: 0 }); // top-left of the picture inside the frame (css px, <= 0)
  const drag = useRef(null);

  const fw = FRAME_W; const fh = Math.round(FRAME_W / ratio);
  const base = nat ? Math.max(fw / nat.w, fh / nat.h) : 1; // scale at which the picture just covers the frame
  const scale = base * zoom;
  const clamp = (p, sc) => nat ? ({
    x: Math.min(0, Math.max(fw - nat.w * sc, p.x)),
    y: Math.min(0, Math.max(fh - nat.h * sc, p.y)),
  }) : p;

  // centre the picture when it has loaded
  const onLoad = (e) => {
    const w = e.target.naturalWidth; const h = e.target.naturalHeight;
    const b = Math.max(fw / w, fh / h);
    setNat({ w, h }); setZoom(1); setPos({ x: (fw - w * b) / 2, y: (fh - h * b) / 2 });
  };

  // zoom around the centre of the frame
  const changeZoom = (z) => {
    if (!nat) return;
    const nz = Math.min(MAX_ZOOM, Math.max(1, z));
    const ns = base * nz;
    const cx = (fw / 2 - pos.x) / scale; const cy = (fh / 2 - pos.y) / scale; // the picture point under the frame centre
    setZoom(nz);
    setPos(clamp({ x: fw / 2 - cx * ns, y: fh / 2 - cy * ns }, ns));
  };

  // The page may be shown with CSS zoom (the app renders at 85%), so pointer distances are converted with the frame's own scale.
  const k = () => { const el = frameRef.current; return el && el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1; };
  const down = (e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, start: pos }; };
  const move = (e) => {
    if (!drag.current) return;
    const kk = k();
    setPos(clamp({ x: drag.current.start.x + (e.clientX - drag.current.x) / kk, y: drag.current.start.y + (e.clientY - drag.current.y) / kk }, scale));
  };
  const up = () => { drag.current = null; };
  const wheel = (e) => { e.preventDefault(); changeZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); };

  const crop = nat ? { x: -pos.x / (nat.w * scale), y: -pos.y / (nat.h * scale), w: fw / (nat.w * scale), h: fh / (nat.h * scale) } : null;
  const px = crop ? Math.round(crop.w * nat.w) : 0; // width of the chosen part in real picture pixels
  const small = !!nat && px < minWidth;

  const btn = (primary) => ({
    padding: '11px 22px', borderRadius: 10, border: primary ? 'none' : `1px solid ${colors.border}`, cursor: 'pointer', fontWeight: 700, fontSize: 14,
    background: primary ? colors.primary : '#fff', color: primary ? colors.onPrimary : colors.text, opacity: (primary && (small || busy || !nat)) ? 0.5 : 1,
  });

  // Rendered straight into <body> (like the app's other popups): inside a scrolling screen an ancestor's transform would move a fixed layer away.
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(15,23,42,0.62)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ background: '#fff', borderRadius: 16, padding: 22, width: fw + 44, maxWidth: '100%', boxShadow: '0 24px 60px rgba(0,0,0,0.35)', fontFamily: 'inherit' }}>
        <div style={{ fontSize: 18, fontWeight: 800, color: colors.text }}>{title}</div>
        <div style={{ fontSize: 13, color: colors.muted, margin: '6px 0 14px', lineHeight: 1.5 }}>
          This frame is exactly what the login page shows. Drag the picture to move it, use the slider to zoom.
        </div>

        <div
          ref={frameRef} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}
          style={{ position: 'relative', width: fw, height: fh, maxWidth: '100%', overflow: 'hidden', borderRadius: 12, background: '#0f172a', cursor: drag.current ? 'grabbing' : 'grab', touchAction: 'none', userSelect: 'none' }}
        >
          <img
            src={url} alt="" draggable={false} onLoad={onLoad}
            style={{ position: 'absolute', left: pos.x, top: pos.y, width: nat ? nat.w * scale : 'auto', height: nat ? nat.h * scale : 'auto', maxWidth: 'none', pointerEvents: 'none', userSelect: 'none' }}
          />
          <div style={{ position: 'absolute', inset: 0, border: '2px solid rgba(255,255,255,0.9)', borderRadius: 12, pointerEvents: 'none', boxShadow: 'inset 0 0 0 1px rgba(15,23,42,0.35)' }} />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16 }}>
          <span style={{ fontSize: 13, color: colors.muted, fontWeight: 700 }}>Zoom</span>
          <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={zoom} onChange={(e) => changeZoom(parseFloat(e.target.value))} style={{ flex: 1, accentColor: colors.primary }} />
          <span style={{ fontSize: 13, color: colors.text, fontWeight: 700, width: 44, textAlign: 'right' }}>{Math.round(zoom * 100)}%</span>
        </div>

        <div style={{ fontSize: 12.5, marginTop: 8, minHeight: 18, color: small ? colors.danger : colors.muted }}>
          {nat ? (small
            ? `The chosen part is only ${px}px wide. Zoom out or pick a bigger picture (at least ${minWidth}px wide).`
            : `Selected part: ${px} × ${Math.round(crop.h * nat.h)} px (picture ${nat.w} × ${nat.h}).`) : 'Loading the picture…'}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 14 }}>
          <button type="button" style={btn(false)} onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" style={btn(true)} disabled={small || busy || !nat} onClick={() => onConfirm(crop)}>{busy ? 'Uploading…' : confirmText}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
