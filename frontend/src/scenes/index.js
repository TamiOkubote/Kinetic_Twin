import Home from './Home.jsx';
import Live from './Live.jsx';
import Twin from './Twin.jsx';
import Reflex from './Reflex.jsx';
import Capture from './Capture.jsx';

export const SCENES = [
  {id: 'home', label: 'Home', title: 'Twin', blurb: 'Opening hologram', Component: Home},
  {id: 'live', label: 'Live', title: 'Hand reconstruction', blurb: 'Camera + landmarks', Component: Live},
  {id: 'twin', label: 'Twin', title: 'Twin projection', blurb: 'Dithered 3D twins', Component: Twin},
  {id: 'reflex', label: 'Reflex', title: 'ReflexAI', blurb: 'Spatial reaction target', Component: Reflex},
  {id: 'capture', label: 'Capture', title: 'NeuroHand', blurb: 'Capture, angles, export', Component: Capture},
];
