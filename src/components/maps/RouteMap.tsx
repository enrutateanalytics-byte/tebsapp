import { GoogleMap, Polyline, Marker, InfoWindow } from '@react-google-maps/api';
import { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { KmlStop } from '@/lib/kmlParser';

interface RouteMapProps {
  coordinates: { lat: number; lng: number }[];
  stops?: KmlStop[];
  routeId?: string;
  className?: string;
}

interface GpsPosition {
  id: string;
  unit_id: string;
  latitude: number;
  longitude: number;
  recorded_at: string;
  units?: { plate_number: string; driver_name: string | null } | null;
}

const containerStyle = {
  width: '100%',
  height: '100%',
};

const RouteMap = ({ coordinates, stops = [], routeId, className }: RouteMapProps) => {
  const [selectedStop, setSelectedStop] = useState<{ stop: KmlStop; index: number } | null>(null);
  const queryClient = useQueryClient();
  const pollIntervalRef = useRef(5000); // Start with 5 seconds
  const lastSyncRef = useRef<string | null>(null);

  // Get assignments for this route
  const { data: assignments } = useQuery({
    queryKey: ['route-assignments', routeId],
    queryFn: async () => {
      if (!routeId) return [];
      const { data, error } = await supabase
        .from('assignments')
        .select('unit_id')
        .eq('route_id', routeId)
        .eq('status', 'in_progress');
      if (error) throw error;
      return data;
    },
    enabled: !!routeId,
  });

  const unitIds = [...new Set(assignments?.map(a => a.unit_id) || [])];

  // Get GPS positions for assigned units
  const { data: gpsPositions } = useQuery({
    queryKey: ['route-gps-positions', unitIds],
    queryFn: async () => {
      if (unitIds.length === 0) return [];
      const { data, error } = await supabase
        .from('gps_positions')
        .select('id, unit_id, latitude, longitude, recorded_at, units(plate_number, driver_name)')
        .in('unit_id', unitIds)
        .order('recorded_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      
      // Get only the latest position per unit
      const latestByUnit = new Map<string, GpsPosition>();
      (data as GpsPosition[]).forEach(pos => {
        if (!latestByUnit.has(pos.unit_id)) {
          latestByUnit.set(pos.unit_id, pos);
        }
      });
      
      const positions = Array.from(latestByUnit.values());
      if (positions.length > 0) {
        lastSyncRef.current = positions[0].recorded_at;
      }
      return positions;
    },
    enabled: unitIds.length > 0,
    refetchInterval: 10000, // Fallback polling every 10 seconds
  });

  // Realtime subscription for GPS updates
  useEffect(() => {
    if (unitIds.length === 0) return;

    const channel = supabase
      .channel(`route-gps-${routeId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'gps_positions',
        },
        (payload) => {
          // Check if the update is for one of our units
          const newRecord = payload.new as GpsPosition | undefined;
          if (newRecord && unitIds.includes(newRecord.unit_id)) {
            console.log('Realtime GPS update received:', newRecord.unit_id);
            // Invalidate query to refresh positions
            queryClient.invalidateQueries({ queryKey: ['route-gps-positions', unitIds] });
            pollIntervalRef.current = 5000; // Reset poll interval on realtime event
          }
        }
      )
      .subscribe((status, err) => {
        if (status === 'SUBSCRIBED') {
          console.log('Subscribed to GPS realtime updates for route:', routeId);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('Realtime channel error, relying on polling fallback');
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [unitIds, routeId, queryClient]);

  // Polling fallback with exponential backoff
  useEffect(() => {
    if (unitIds.length === 0) return;

    const poll = async () => {
      try {
        const query = supabase
          .from('gps_positions')
          .select('id, unit_id, latitude, longitude, recorded_at')
          .in('unit_id', unitIds)
          .order('recorded_at', { ascending: false });

        // Only fetch newer records if we have a last sync timestamp
        if (lastSyncRef.current) {
          query.gt('recorded_at', lastSyncRef.current);
        }

        const { data, error } = await query.limit(unitIds.length);

        if (!error && data && data.length > 0) {
          console.log('Polling detected new GPS data:', data.length, 'records');
          queryClient.invalidateQueries({ queryKey: ['route-gps-positions', unitIds] });
          pollIntervalRef.current = 5000; // Reset on new data
        } else {
          // No new data, increase interval (max 30 seconds)
          pollIntervalRef.current = Math.min(pollIntervalRef.current * 1.5, 30000);
        }
      } catch (error) {
        console.error('Polling error:', error);
        pollIntervalRef.current = Math.min(pollIntervalRef.current * 1.5, 30000);
      }
    };

    const intervalId = setInterval(() => {
      poll();
    }, pollIntervalRef.current);

    return () => clearInterval(intervalId);
  }, [unitIds, queryClient]);

  const center = useMemo(() => {
    if (coordinates.length === 0) {
      return { lat: 32.5149, lng: -117.0382 }; // Default: Tijuana, BC
    }
    const sumLat = coordinates.reduce((acc, c) => acc + c.lat, 0);
    const sumLng = coordinates.reduce((acc, c) => acc + c.lng, 0);
    return {
      lat: sumLat / coordinates.length,
      lng: sumLng / coordinates.length,
    };
  }, [coordinates]);

  const bounds = useMemo(() => {
    if (!window.google) return null;
    if (coordinates.length === 0 && (!gpsPositions || gpsPositions.length === 0) && stops.length === 0) return null;
    
    const bounds = new window.google.maps.LatLngBounds();
    coordinates.forEach((coord) => {
      bounds.extend(coord);
    });
    stops.forEach((stop) => {
      bounds.extend({ lat: stop.lat, lng: stop.lng });
    });
    gpsPositions?.forEach((pos) => {
      bounds.extend({ lat: Number(pos.latitude), lng: Number(pos.longitude) });
    });
    return bounds;
  }, [coordinates, stops, gpsPositions]);

  return (
    <div className={className}>
      <GoogleMap
        mapContainerStyle={containerStyle}
        center={center}
        zoom={12}
        onLoad={(map) => {
          if (bounds) {
            map.fitBounds(bounds);
          }
        }}
      >
        {coordinates.length > 1 && (
          <Polyline
            path={coordinates}
            options={{
              strokeColor: '#3b82f6',
              strokeOpacity: 0.8,
              strokeWeight: 4,
            }}
          />
        )}
        
        {/* Stop markers */}
        {stops.map((stop, index) => (
          <Marker
            key={`stop-${index}`}
            position={{ lat: stop.lat, lng: stop.lng }}
            title={stop.name || `Parada ${index + 1}`}
            onClick={() => setSelectedStop({ stop, index })}
            icon={{
              url: 'data:image/svg+xml,' + encodeURIComponent(`
                <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">
                  <circle cx="14" cy="14" r="12" fill="hsl(262, 83%, 58%)" stroke="white" stroke-width="2"/>
                  <text x="14" y="18" text-anchor="middle" fill="white" font-size="11" font-weight="bold" font-family="Arial">${index + 1}</text>
                </svg>
              `),
              scaledSize: new window.google.maps.Size(28, 28),
              anchor: new window.google.maps.Point(14, 14),
            }}
          />
        ))}
        
        {/* Stop InfoWindow */}
        {selectedStop && (
          <InfoWindow
            position={{ lat: selectedStop.stop.lat, lng: selectedStop.stop.lng }}
            onCloseClick={() => setSelectedStop(null)}
          >
            <div className="p-1 min-w-[150px]">
              <div className="flex items-center gap-2 mb-1">
                <span className="w-6 h-6 bg-purple-600 text-white rounded-full flex items-center justify-center text-xs font-bold">
                  {selectedStop.index + 1}
                </span>
                <span className="font-semibold text-sm text-gray-800">Parada {selectedStop.index + 1}</span>
              </div>
              <p className="text-sm text-gray-700">{selectedStop.stop.name || 'Sin nombre'}</p>
            </div>
          </InfoWindow>
        )}
        
        {/* Unit markers */}
        {gpsPositions?.map((pos) => (
          <Marker
            key={pos.id}
            position={{ lat: Number(pos.latitude), lng: Number(pos.longitude) }}
            title={`${pos.units?.plate_number || 'Unidad'} - ${pos.units?.driver_name || 'Sin conductor'}`}
            icon={{
              url: '/images/bus-icon.png',
              scaledSize: new window.google.maps.Size(40, 40),
              anchor: new window.google.maps.Point(20, 20),
            }}
          />
        ))}
      </GoogleMap>
    </div>
  );
};

export default RouteMap;
