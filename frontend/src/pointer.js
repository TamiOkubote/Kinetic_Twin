// Normalised pointer position (-1..1), eased each frame; drives parallax only, never hand data.
export const pointer = {raw: {x: 0, y: 0}, smooth: {x: 0, y: 0}};
addEventListener('pointermove', e => {
  pointer.raw.x = e.clientX / innerWidth * 2 - 1;
  pointer.raw.y = e.clientY / innerHeight * 2 - 1;
}, {passive: true});
const ease = () => {
  pointer.smooth.x += (pointer.raw.x - pointer.smooth.x) * .06;
  pointer.smooth.y += (pointer.raw.y - pointer.smooth.y) * .06;
  requestAnimationFrame(ease);
};
requestAnimationFrame(ease);
