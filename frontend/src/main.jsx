import { createRoot } from 'react-dom/client';
import 'lenis/dist/lenis.css';
import './styles.css';
import App from './App.jsx';
import { connect } from './engine/store.js';

connect();
createRoot(document.getElementById('root')).render(<App />);
