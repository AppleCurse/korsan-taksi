import React from 'react';
import { Navigation, Radio } from 'lucide-react';
import { ISTANBUL_COORDS } from '../../../shared/types';
import type { DriverLocationUpdate, RideStatus } from '../../../shared/types';

interface LiveRouteTrackerProps {
  pickupRegion: string;
  dropoffRegion: string;
  driverLocation?: DriverLocationUpdate | null;
  status: RideStatus;
}

const SVG_W = 440;
const SVG_H = 190;
const PAD_X = 36;
const PAD_Y = 26;

// Istanbul bounding box covering IST (41.2753, 28.7519) to SAW (40.8986, 29.3092)
const MIN_LNG = 28.70;
const MAX_LNG = 29.36;
const MIN_LAT = 40.86;
const MAX_LAT = 41.32;

function projectCoord(lat: number, lng: number): { x: number; y: number } {
  const normX = (lng - MIN_LNG) / (MAX_LNG - MIN_LNG);
  const normY = (MAX_LAT - lat) / (MAX_LAT - MIN_LAT);
  const x = PAD_X + Math.max(0, Math.min(1, normX)) * (SVG_W - PAD_X * 2);
  const y = PAD_Y + Math.max(0, Math.min(1, normY)) * (SVG_H - PAD_Y * 2);
  return { x, y };
}

function formatTimeHMS(iso: string): string {
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '—';
  }
}

export function LiveRouteTracker({
  pickupRegion,
  dropoffRegion,
  driverLocation,
  status,
}: LiveRouteTrackerProps) {
  const pickupCoord = ISTANBUL_COORDS[pickupRegion] ?? { lat: 41.037, lng: 28.985 };
  const dropoffCoord = ISTANBUL_COORDS[dropoffRegion] ?? { lat: 41.0422, lng: 29.0067 };

  const p1 = projectCoord(pickupCoord.lat, pickupCoord.lng);
  const p2 = projectCoord(dropoffCoord.lat, dropoffCoord.lng);

  // Subtle curved bezier control point for route arc
  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2 - 14;
  const pathD = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;

  const driverPoint = driverLocation
    ? projectCoord(driverLocation.lat, driverLocation.lng)
    : null;

  return (
    <div className="rounded-xl bg-[#090D16] border border-slate-800 overflow-hidden">
      {/* Header bar */}
      <div className="px-3.5 py-2 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 font-semibold text-slate-200">
          <Radio
            className={`w-3.5 h-3.5 ${
              driverLocation
                ? 'text-emerald-400 animate-pulse'
                : 'text-amber-400'
            }`}
          />
          <span>
            Canlı Rota İzleme ({status === 'IN_PROGRESS' ? 'Yolculukta' : 'Şoför Yolda'})
          </span>
        </div>
        {driverLocation ? (
          <div className="flex items-center gap-2 text-emerald-400 font-mono tabular-nums text-[10px]">
            <span>
              {driverLocation.lat.toFixed(4)}, {driverLocation.lng.toFixed(4)}
            </span>
            <span className="text-slate-500">•</span>
            <span className="text-slate-400">
              Son: {formatTimeHMS(driverLocation.updatedAt)}
            </span>
          </div>
        ) : (
          <span className="text-[10px] text-slate-400">
            Canlı GPS konumu bekleniyor...
          </span>
        )}
      </div>

      {/* Interactive SVG Map */}
      <div className="relative">
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-44 block select-none"
          role="img"
          aria-label={`${pickupRegion} - ${dropoffRegion} canlı rota haritası`}
        >
          <defs>
            <linearGradient id="routeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#10B981" />
              <stop offset="100%" stopColor="#38BDF8" />
            </linearGradient>
            <pattern
              id="dispatchGrid"
              width="24"
              height="24"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 24 0 L 0 0 0 24"
                fill="none"
                stroke="#1E293B"
                strokeWidth="0.6"
              />
            </pattern>
          </defs>

          {/* Background & Grid */}
          <rect width={SVG_W} height={SVG_H} fill="#070B13" />
          <rect width={SVG_W} height={SVG_H} fill="url(#dispatchGrid)" opacity="0.65" />

          {/* Stylized Bosphorus Strait water band */}
          <path
            d="M 232 0 C 228 55, 220 95, 214 145 C 210 168, 206 180, 204 190 L 222 190 C 226 172, 232 150, 235 128 C 239 95, 245 50, 248 0 Z"
            fill="#0EA5E9"
            opacity="0.09"
          />

          {/* Faint Istanbul reference nodes */}
          {Object.entries(ISTANBUL_COORDS).map(([regionName, coord]) => {
            const pt = projectCoord(coord.lat, coord.lng);
            const isEndpoint =
              regionName === pickupRegion || regionName === dropoffRegion;
            if (isEndpoint) return null;
            return (
              <g key={regionName} opacity="0.45">
                <circle cx={pt.x} cy={pt.y} r="2" fill="#475569" />
              </g>
            );
          })}

          {/* Route Path */}
          <path
            d={pathD}
            fill="none"
            stroke="url(#routeGrad)"
            strokeWidth="2.5"
            strokeDasharray="6 4"
            strokeLinecap="round"
          />

          {/* Pickup Pin */}
          <g transform={`translate(${p1.x}, ${p1.y})`}>
            <circle r="9" fill="#10B981" opacity="0.2" />
            <circle r="5" fill="#10B981" stroke="#090D16" strokeWidth="1.5" />
            <text
              y="-11"
              textAnchor="middle"
              fill="#6EE7B7"
              fontSize="9"
              fontWeight="600"
            >
              {pickupRegion.split(' (')[0]}
            </text>
          </g>

          {/* Dropoff Pin */}
          <g transform={`translate(${p2.x}, ${p2.y})`}>
            <circle r="9" fill="#38BDF8" opacity="0.2" />
            <circle r="5" fill="#38BDF8" stroke="#090D16" strokeWidth="1.5" />
            <text
              y="17"
              textAnchor="middle"
              fill="#7DD3FC"
              fontSize="9"
              fontWeight="600"
            >
              {dropoffRegion.split(' (')[0]}
            </text>
          </g>

          {/* Live Driver Pin */}
          {driverPoint && (
            <g
              transform={`translate(${driverPoint.x}, ${driverPoint.y})`}
              className="transition-all duration-700 ease-out"
            >
              <circle r="14" fill="#F59E0B" opacity="0.22">
                <animate
                  attributeName="r"
                  values="10;18;10"
                  dur="2s"
                  repeatCount="indefinite"
                />
                <animate
                  attributeName="opacity"
                  values="0.35;0.05;0.35"
                  dur="2s"
                  repeatCount="indefinite"
                />
              </circle>
              <circle
                r="7.5"
                fill="#F59E0B"
                stroke="#090D16"
                strokeWidth="2"
              />
              <g
                transform={`rotate(${driverLocation?.heading ?? 0})`}
              >
                <polygon
                  points="0,-4.5 3.2,3.5 0,1.8 -3.2,3.5"
                  fill="#090D16"
                />
              </g>
            </g>
          )}
        </svg>

        {/* Legend overlay */}
        <div className="px-3.5 py-2 bg-[#0D1320]/80 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-400">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              Alış
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-sky-400" />
              Varış
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              Şoför (Canlı)
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-slate-300">
            <Navigation className="w-3 h-3 text-sky-400" />
            İstanbul GPS Telemetri
          </span>
        </div>
      </div>
    </div>
  );
}
