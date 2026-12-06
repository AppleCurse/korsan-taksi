import React from 'react';
import {
  ISTANBUL_REGION_COORDS,
  estimateZoneRouteMetrics,
  type VehicleCategory,
} from '../../shared/contracts.js';
import { Navigation, Clock, Route } from 'lucide-react';

export interface TelemetrySnapshot {
  lat: number;
  lng: number;
  progressPct: number;
  remainingKm: number;
  remainingEtaMin: number;
  speedKmh: number;
  statusNote: string;
  updatedAt: string;
}

interface IstanbulRouteMapProps {
  pickupRegion: string;
  dropoffRegion: string;
  vehicleCategory?: VehicleCategory;
  telemetry?: TelemetrySnapshot | null;
  compact?: boolean;
}

// Geographic bounding box covering Istanbul metropolitan zones (28.70E..29.36E, 40.86N..41.30N)
const MIN_LNG = 28.70;
const MAX_LNG = 29.36;
const MIN_LAT = 40.86;
const MAX_LAT = 41.30;

function projectCoord(lat: number, lng: number): { x: number; y: number } {
  const x = ((lng - MIN_LNG) / (MAX_LNG - MIN_LNG)) * 520 + 40;
  const y = ((MAX_LAT - lat) / (MAX_LAT - MIN_LAT)) * 220 + 30;
  return {
    x: Math.max(24, Math.min(576, Number(x.toFixed(1)))),
    y: Math.max(20, Math.min(260, Number(y.toFixed(1)))),
  };
}

export function IstanbulRouteMap({
  pickupRegion,
  dropoffRegion,
  vehicleCategory = 'STANDART',
  telemetry,
  compact = false,
}: IstanbulRouteMapProps) {
  const metrics = estimateZoneRouteMetrics(pickupRegion, dropoffRegion, vehicleCategory);
  const fromCoord = ISTANBUL_REGION_COORDS[pickupRegion] ?? ISTANBUL_REGION_COORDS['Kadıköy / Moda'];
  const toCoord = ISTANBUL_REGION_COORDS[dropoffRegion] ?? ISTANBUL_REGION_COORDS['Beşiktaş / Levent'];

  const startPt = projectCoord(fromCoord.lat, fromCoord.lng);
  const endPt = projectCoord(toCoord.lat, toCoord.lng);

  // Curved quadratic Bezier control point for clear visual arc
  const midX = (startPt.x + endPt.x) / 2;
  const midY = Math.min(startPt.y, endPt.y) - (pickupRegion === dropoffRegion ? 0 : 28);

  const vehiclePt = telemetry
    ? projectCoord(telemetry.lat, telemetry.lng)
    : null;

  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-950 text-white overflow-hidden">
      <div className="px-4 py-2.5 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-semibold text-slate-200">
          <Navigation className="w-3.5 h-3.5 text-emerald-400" />
          <span>İstanbul Bölge & Rota Görünümü</span>
          {metrics.crossesBosphorus && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/25 text-indigo-200 border border-indigo-400/30">
              Kıtalararası Geçiş
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 text-slate-300">
          <span className="inline-flex items-center gap-1">
            <Route className="w-3.5 h-3.5 text-indigo-400" />
            {telemetry ? `Kalan: ${telemetry.remainingKm} km` : `~${metrics.distanceKm} km`}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            {telemetry ? `${telemetry.remainingEtaMin} dk` : `~${metrics.estimatedDurationMin} dk`}
          </span>
        </div>
      </div>

      <div className={compact ? 'h-44 w-full' : 'h-56 w-full'}>
        <svg
          viewBox="0 0 600 280"
          className="w-full h-full select-none"
          role="img"
          aria-label={`${pickupRegion} - ${dropoffRegion} rota haritası`}
        >
          <defs>
            <linearGradient id="seaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0f172a" />
              <stop offset="100%" stopColor="#020617" />
            </linearGradient>
            <linearGradient id="routeGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#34d399" />
              <stop offset="100%" stopColor="#818cf8" />
            </linearGradient>
          </defs>

          <rect width="600" height="280" fill="url(#seaGrad)" />

          {/* Subtle Europe & Anatolia landmass silhouettes */}
          <path
            d="M 15 20 L 285 20 L 272 115 L 258 190 L 15 215 Z"
            fill="#1e293b"
            opacity="0.72"
          />
          <path
            d="M 308 35 L 585 35 L 585 255 L 325 225 L 295 155 Z"
            fill="#1e293b"
            opacity="0.72"
          />

          {/* Bosphorus Channel */}
          <path
            d="M 296 15 Q 282 105 278 185"
            stroke="#0284c7"
            strokeWidth="12"
            strokeLinecap="round"
            fill="none"
            opacity="0.35"
          />

          <text x="32" y="264" fill="#64748b" fontSize="10" fontWeight="600">
            AVRUPA YAKASI
          </text>
          <text x="480" y="264" fill="#64748b" fontSize="10" fontWeight="600">
            ANADOLU YAKASI
          </text>

          {/* All Istanbul Region Nodes */}
          {Object.entries(ISTANBUL_REGION_COORDS).map(([name, info]) => {
            const pt = projectCoord(info.lat, info.lng);
            const isStart = name === pickupRegion;
            const isEnd = name === dropoffRegion;
            return (
              <g key={name}>
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isStart || isEnd ? 6 : 3}
                  fill={isStart ? '#10b981' : isEnd ? '#6366f1' : '#475569'}
                  stroke={isStart || isEnd ? '#ffffff' : 'none'}
                  strokeWidth={isStart || isEnd ? 2 : 0}
                />
                {(isStart || isEnd || !compact) && (
                  <text
                    x={pt.x}
                    y={pt.y - 9}
                    textAnchor="middle"
                    fill={isStart ? '#6ee7b7' : isEnd ? '#c7d2fe' : '#94a3b8'}
                    fontSize={isStart || isEnd ? '10.5' : '8.5'}
                    fontWeight={isStart || isEnd ? '700' : '500'}
                  >
                    {info.shortLabel}
                  </text>
                )}
              </g>
            );
          })}

          {/* Active Route Arc */}
          {pickupRegion !== dropoffRegion && (
            <path
              d={`M ${startPt.x} ${startPt.y} Q ${midX} ${midY} ${endPt.x} ${endPt.y}`}
              stroke="url(#routeGrad)"
              strokeWidth="3.5"
              strokeDasharray="7 5"
              fill="none"
            />
          )}

          {/* Live Matched Vehicle Marker */}
          {vehiclePt && (
            <g>
              <circle
                cx={vehiclePt.x}
                cy={vehiclePt.y}
                r="11"
                fill="#f59e0b"
                opacity="0.25"
              />
              <circle
                cx={vehiclePt.x}
                cy={vehiclePt.y}
                r="6"
                fill="#fbbf24"
                stroke="#0f172a"
                strokeWidth="2"
              />
              <text
                x={vehiclePt.x}
                y={vehiclePt.y + 18}
                textAnchor="middle"
                fill="#fde68a"
                fontSize="9.5"
                fontWeight="700"
              >
                Sürücü (%{Math.round(telemetry!.progressPct)})
              </text>
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}
