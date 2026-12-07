import React, { useEffect, useState } from 'react';
import { Car, Navigation, UserCheck, Compass } from 'lucide-react';
import gtaMapImg from '../assets/gta-istanbul-map.jpg';

interface MissionBlip {
  id: string;
  pickupName: string;
  dropoffName: string;
  x: number; // percentage 0-100
  y: number; // percentage 0-100
  destX: number;
  destY: number;
  passengers: number;
  vehicleType: 'Sarı Taksi' | 'VIP Vito' | 'Özel Araç';
  fare: string;
  nearbyDrivers: number;
}

const MISSIONS: MissionBlip[] = [
  {
    id: 'm1',
    pickupName: 'Kadıköy İskele',
    dropoffName: 'Beşiktaş Meydan',
    x: 68,
    y: 72,
    destX: 57,
    destY: 42,
    passengers: 2,
    vehicleType: 'Sarı Taksi',
    fare: '650 ₺',
    nearbyDrivers: 4,
  },
  {
    id: 'm2',
    pickupName: 'Beşiktaş / Levent',
    dropoffName: 'İST Havalimanı',
    x: 57,
    y: 42,
    destX: 16,
    destY: 22,
    passengers: 3,
    vehicleType: 'VIP Vito',
    fare: '1.450 ₺',
    nearbyDrivers: 3,
  },
  {
    id: 'm3',
    pickupName: 'Taksim Meydan',
    dropoffName: 'Ataşehir Finans',
    x: 47,
    y: 48,
    destX: 83,
    destY: 66,
    passengers: 1,
    vehicleType: 'Özel Araç',
    fare: '540 ₺',
    nearbyDrivers: 5,
  },
  {
    id: 'm4',
    pickupName: 'Üsküdar Sahil',
    dropoffName: 'Bakırköy',
    x: 66,
    y: 54,
    destX: 25,
    destY: 74,
    passengers: 2,
    vehicleType: 'Sarı Taksi',
    fare: '590 ₺',
    nearbyDrivers: 3,
  },
];

interface MapVehicle {
  id: string;
  label: string;
  plate: string;
  type: 'TAXI' | 'VIP' | 'SPECIAL';
  waypoints: Array<{ x: number; y: number; deg: number }>;
}

const VEHICLES: MapVehicle[] = [
  {
    id: 'v1',
    label: 'Mercedes E-Serisi Taksi',
    plate: '34 TSL 78',
    type: 'TAXI',
    waypoints: [
      { x: 69, y: 74, deg: -35 },
      { x: 64, y: 58, deg: -20 },
      { x: 58, y: 45, deg: -45 },
      { x: 65, y: 55, deg: 140 },
    ],
  },
  {
    id: 'v2',
    label: 'Mercedes Vito VIP',
    plate: '34 VIP 99',
    type: 'VIP',
    waypoints: [
      { x: 54, y: 38, deg: 110 },
      { x: 66, y: 44, deg: 130 },
      { x: 76, y: 58, deg: 160 },
      { x: 62, y: 48, deg: -50 },
    ],
  },
  {
    id: 'v3',
    label: 'Toyota Corolla Taksi',
    plate: '34 TKS 14',
    type: 'TAXI',
    waypoints: [
      { x: 42, y: 52, deg: 35 },
      { x: 49, y: 46, deg: 65 },
      { x: 44, y: 62, deg: -150 },
      { x: 35, y: 58, deg: -90 },
    ],
  },
  {
    id: 'v4',
    label: 'VW Passat Özel Transfer',
    plate: '34 KNF 42',
    type: 'SPECIAL',
    waypoints: [
      { x: 28, y: 68, deg: 20 },
      { x: 36, y: 54, deg: 40 },
      { x: 48, y: 38, deg: 85 },
      { x: 38, y: 48, deg: -120 },
    ],
  },
  {
    id: 'v5',
    label: 'Sarı Taksi (Kadıköy)',
    plate: '34 TJK 55',
    type: 'TAXI',
    waypoints: [
      { x: 78, y: 70, deg: -80 },
      { x: 71, y: 66, deg: -110 },
      { x: 74, y: 76, deg: 95 },
      { x: 82, y: 72, deg: 15 },
    ],
  },
];

export function GtaIstanbulMap() {
  const [selectedMissionId, setSelectedMissionId] = useState<string>('m1');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setTick((t) => t + 1);
    }, 2200);
    return () => window.clearInterval(id);
  }, []);

  const activeMission = MISSIONS.find((m) => m.id === selectedMissionId) ?? MISSIONS[0];

  return (
    <div className="rounded-3xl bg-[#0B0D13] border border-yellow-400/25 shadow-[0_28px_80px_rgba(0,0,0,0.85)] overflow-hidden">
      {/* GTA Radar Top Bar */}
      <div className="px-4 py-2.5 bg-[#0E1018] border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-yellow-400 animate-ping" />
          <span className="font-display text-xs sm:text-sm font-extrabold tracking-wide text-white uppercase">
            İstanbul Canlı Görev & Taksi Haritası
          </span>
        </div>
        <div className="flex items-center gap-3 text-[10px] font-semibold">
          <span className="inline-flex items-center gap-1 text-yellow-300">
            <span className="h-2 w-2 rounded-sm bg-yellow-400" /> Sarı Taksi
          </span>
          <span className="inline-flex items-center gap-1 text-amber-200">
            <span className="h-2 w-2 rounded-sm bg-white border border-yellow-400" /> VIP Vito
          </span>
          <span className="inline-flex items-center gap-1 text-sky-300">
            <span className="h-2 w-2 rounded-sm bg-sky-400" /> Özel Araç
          </span>
          <span className="inline-flex items-center gap-1 text-rose-300">
            <span className="h-2 w-2 rounded-full bg-rose-500" /> Yolcu Bekliyor
          </span>
        </div>
      </div>

      {/* Top-Down Interactive GTA Map Viewport */}
      <div className="relative w-full aspect-[16/9] bg-[#06070B] overflow-hidden select-none">
        <img
          src={gtaMapImg}
          alt="İstanbul Kuş Bakışı Taksi Haritası"
          className="w-full h-full object-cover opacity-90"
        />
        {/* Subtle dark vignette for crisp HUD contrast */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#090A0F] via-transparent to-[#090A0F]/40" />

        {/* Active GTA GPS Route Line SVG Overlay */}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 w-full h-full">
          <line
            x1={activeMission.x}
            y1={activeMission.y}
            x2={activeMission.destX}
            y2={activeMission.destY}
            stroke="#FACC15"
            strokeWidth="0.7"
            strokeDasharray="1.8 1.2"
          />
          <circle
            cx={activeMission.destX}
            cy={activeMission.destY}
            r="1.4"
            fill="#38BDF8"
            stroke="#090A0F"
            strokeWidth="0.4"
          />
        </svg>

        {/* Destination Label */}
        <div
          style={{ left: `${activeMission.destX}%`, top: `${activeMission.destY}%` }}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-6 rounded-md bg-sky-500/90 text-slate-950 px-2 py-0.5 text-[10px] font-extrabold shadow-lg whitespace-nowrap"
        >
          🏁 {activeMission.dropoffName}
        </div>

        {/* Moving Top-Down Taxis / VIPs / Special Cars */}
        {VEHICLES.map((v, i) => {
          const wp = v.waypoints[(tick + i) % v.waypoints.length];
          const colorClass =
            v.type === 'TAXI'
              ? 'bg-yellow-400 text-slate-950 border-slate-950 shadow-[0_0_16px_rgba(250,204,21,0.75)]'
              : v.type === 'VIP'
                ? 'bg-slate-950 text-yellow-300 border-yellow-400 shadow-[0_0_16px_rgba(250,204,21,0.5)]'
                : 'bg-sky-400 text-slate-950 border-slate-950 shadow-[0_0_14px_rgba(56,189,248,0.65)]';
          return (
            <div
              key={v.id}
              title={`${v.label} (${v.plate})`}
              style={{
                left: `${wp.x}%`,
                top: `${wp.y}%`,
                transform: `translate(-50%, -50%) rotate(${wp.deg}deg)`,
              }}
              className={`absolute transition-all duration-[2000ms] ease-linear rounded-md border-2 px-1.5 py-1 flex items-center gap-0.5 ${colorClass}`}
            >
              <Car className="w-3 h-3" />
            </div>
          );
        })}

        {/* Waiting Passenger Mission Blips */}
        {MISSIONS.map((m) => {
          const isSelected = m.id === activeMission.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setSelectedMissionId(m.id)}
              style={{ left: `${m.x}%`, top: `${m.y}%` }}
              className="absolute -translate-x-1/2 -translate-y-1/2 group focus:outline-none z-10"
            >
              <span
                className={`absolute inset-0 rounded-full animate-ping ${
                  isSelected ? 'bg-yellow-400/70' : 'bg-rose-500/50'
                }`}
              />
              <span
                className={`relative flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-extrabold border shadow-xl transition ${
                  isSelected
                    ? 'bg-yellow-400 text-slate-950 border-white scale-110'
                    : 'bg-[#0E1018]/95 text-white border-rose-400/80 hover:border-yellow-400'
                }`}
              >
                <UserCheck className="w-3 h-3" />
                <span>{m.pickupName}</span>
              </span>
            </button>
          );
        })}

        {/* Bottom-Left GTA Compass Badge */}
        <div className="hidden sm:flex absolute top-3 left-3 items-center gap-1.5 rounded-lg bg-[#090A0F]/85 border border-white/10 px-2.5 py-1 text-[10px] font-mono-hud text-slate-300">
          <Compass className="w-3 h-3 text-yellow-400" />
          <span>KUŞ BAKIŞI · CANLI FİLO</span>
        </div>
      </div>

      {/* Selected GTA Mission HUD Footer */}
      <div className="px-4 py-3 bg-[#0E1018] border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="h-9 w-9 rounded-xl bg-yellow-400 text-slate-950 flex items-center justify-center font-extrabold shrink-0">
            <Navigation className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-white truncate">
              {activeMission.pickupName} → {activeMission.dropoffName}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {activeMission.passengers} Yolcu ·{' '}
              <span className="text-yellow-300 font-semibold">{activeMission.vehicleType}</span> ·{' '}
              {activeMission.nearbyDrivers} araç yakında bekliyor
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono-hud text-sm font-extrabold text-yellow-300 bg-yellow-400/10 border border-yellow-400/30 px-3 py-1 rounded-lg">
            {activeMission.fare}
          </span>
        </div>
      </div>
    </div>
  );
}
