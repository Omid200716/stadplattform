import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// Sista skyddsnät: om något kraschar utanför panelernas egna
// felgränser ska användaren aldrig se en helt vit sida.
class RootErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { crashed: false }; }
  static getDerivedStateFromError() { return { crashed: true }; }
  componentDidCatch(error) { console.error('Dclean root crash', error); }
  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <div className="boot-splash">
        <div className="boot-card">
          <strong>Dclean</strong>
          <p>Något gick fel. Dina bokningar och ditt konto är kvar.</p>
          <button type="button" className="primary-btn"
            onClick={() => window.location.reload()}>Ladda om appen</button>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode><RootErrorBoundary><App /></RootErrorBoundary></React.StrictMode>,
);
