import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

// ✅ TYPE-SAFETY FIX: guard against missing #root element instead of using
// non-null assertion (!). This surfaces a clear error message if the HTML
// template is accidentally broken rather than a cryptic runtime crash.
const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error(
    'Root element #root not found. Make sure index.html contains <div id="root"></div>.'
  );
}

createRoot(rootElement).render(<App />);
