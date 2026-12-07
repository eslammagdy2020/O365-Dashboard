import Mail from './pages/Mail.js';
import { BrowserRouter, Route, Routes } from 'react-router';
import Home from './pages/Home.js';
import PriorityInbox from './pages/PriorityInbox.js';
import Analytics from './pages/Analytics.js';
import Settings from './pages/Settings.js';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/priority" element={<PriorityInbox />} />
        <Route path="/analytics" element={<Analytics />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/mail" element={<Mail />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </BrowserRouter>
  );
}
