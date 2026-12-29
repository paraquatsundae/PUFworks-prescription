import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { PrescriptionMaps } from '../plugins/prescription_map/src/PrescriptionMaps';
import { PaddocksPage } from './pages/PaddocksPage';
import { SatellitePage } from './pages/SatellitePage';
import { AlignmentPage } from './pages/AlignmentPage';
import { esriApiKey } from './lib/esriBasemap';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `px-3 py-2 rounded-lg text-sm font-medium ${isActive ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'}`;

export default function App() {
  return (
    <div className="min-h-full flex flex-col">
      <header className="border-b bg-white px-4 py-3 flex flex-wrap items-center gap-2">
        <strong className="mr-3 text-slate-900">PUF Prescription</strong>
        <NavLink to="/paddocks" className={linkClass}>
          Paddocks
        </NavLink>
        <NavLink to="/maps" className={linkClass}>
          Prescription maps
        </NavLink>
        <NavLink to="/alignment" className={linkClass}>
          Alignment
        </NavLink>
        <NavLink to="/satellite" className={linkClass}>
          Offline satellite
        </NavLink>
        <span className="ml-auto text-xs text-slate-500">Local project · works offline after tiles or imagery are on this machine</span>
      </header>
      {!esriApiKey() && (
        <p className="border-b bg-amber-50 px-4 py-2 text-sm text-amber-950">
          Satellite imagery is waiting on an ArcGIS API key. Add <code>VITE_ARCGIS_API_KEY</code> to
          the app’s <code>.env</code> file, then rebuild.
        </p>
      )}
      <main className="flex-1 min-h-0">
        <Routes>
          <Route path="/" element={<Navigate to="/maps" replace />} />
          <Route path="/paddocks" element={<PaddocksPage />} />
          <Route path="/maps" element={<PrescriptionMaps />} />
          <Route path="/alignment" element={<AlignmentPage />} />
          <Route path="/weed-rx" element={<Navigate to="/maps" replace />} />
          <Route path="/satellite" element={<SatellitePage />} />
        </Routes>
      </main>
    </div>
  );
}
