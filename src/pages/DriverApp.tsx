import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { useToast } from '@/hooks/use-toast';
import { Loader2, LogOut, MapPin, Clock, Building2, Play, CheckCircle, AlertCircle, Plus, Bus } from 'lucide-react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';

interface Assignment {
  id: string;
  assignment_date: string;
  start_time: string | null;
  end_time: string | null;
  status: string;
  actual_start_time: string | null;
  actual_end_time: string | null;
  notes: string | null;
  route: {
    id: string;
    name: string;
    description: string | null;
    client: {
      id: string;
      name: string;
    } | null;
  };
  unit: {
    id: string;
    plate_number: string;
  };
}

interface Driver {
  id: string;
  name: string;
  unit_id: string | null;
}

interface CatalogRoute {
  id: string;
  name: string;
  client_name: string | null;
  default_shift: string | null;
}

interface CatalogUnit {
  id: string;
  plate_number: string;
  brand: string | null;
  model: string | null;
}

const DriverApp = () => {
  const [driver, setDriver] = useState<Driver | null>(null);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [newTripOpen, setNewTripOpen] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [startingTrip, setStartingTrip] = useState(false);
  const [catalogRoutes, setCatalogRoutes] = useState<CatalogRoute[]>([]);
  const [catalogUnits, setCatalogUnits] = useState<CatalogUnit[]>([]);
  const [selectedUnitId, setSelectedUnitId] = useState('');
  const [selectedRouteId, setSelectedRouteId] = useState('');
  const navigate = useNavigate();
  const { toast } = useToast();

  useEffect(() => {
    checkDriverAuth();
  }, []);

  const checkDriverAuth = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        navigate('/driver-login');
        return;
      }

      // Get driver info
      const { data: driverData, error: driverError } = await supabase
        .from('drivers')
        .select('id, name, unit_id')
        .eq('user_id', user.id)
        .eq('is_active', true)
        .maybeSingle();

      if (driverError || !driverData) {
        await supabase.auth.signOut();
        navigate('/driver-login');
        return;
      }

      setDriver(driverData);
      if (driverData.unit_id) setSelectedUnitId(driverData.unit_id);
      await fetchAssignments(driverData.id);
    } catch (error) {
      console.error('Auth check error:', error);
      navigate('/driver-login');
    } finally {
      setLoading(false);
    }
  };

  const fetchAssignments = async (driverId: string | null) => {
    if (!driverId) {
      setAssignments([]);
      return;
    }

    const today = format(new Date(), 'yyyy-MM-dd');
    
    const { data, error } = await supabase
      .from('assignments')
      .select(`
        id,
        assignment_date,
        start_time,
        end_time,
        status,
        actual_start_time,
        actual_end_time,
        notes,
        route:routes (
          id,
          name,
          description,
          client:clients (
            id,
            name
          )
        ),
        unit:units (
          id,
          plate_number
        )
      `)
      .eq('driver_id', driverId)
      .eq('assignment_date', today)
      .order('start_time', { ascending: true });

    if (error) {
      console.error('Error fetching assignments:', error);
      toast({
        title: 'Error',
        description: 'No se pudieron cargar las asignaciones',
        variant: 'destructive',
      });
      return;
    }

    // Transform data to match the interface
    const transformedData = (data || []).map((item: any) => ({
      ...item,
      route: item.route,
      unit: item.unit,
    }));

    setAssignments(transformedData);
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate('/driver-login');
  };

  const getStatusBadge = (assignment: Assignment) => {
    if (assignment.actual_end_time) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">
          <CheckCircle className="w-3 h-3" />
          Finalizado
        </span>
      );
    }
    if (assignment.actual_start_time) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
          <Play className="w-3 h-3" />
          En curso
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400">
        <AlertCircle className="w-3 h-3" />
        Pendiente
      </span>
    );
  };

  const handleTripClick = (assignmentId: string) => {
    navigate(`/driver-app/trip/${assignmentId}`);
  };

  const handleOpenNewTrip = async () => {
    setNewTripOpen(true);
    if (catalogRoutes.length > 0 && catalogUnits.length > 0) return;

    setCatalogLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_driver_catalog');
      if (error) throw error;
      const payload = data as { routes?: CatalogRoute[]; units?: CatalogUnit[] } | null;
      const routes = payload?.routes || [];
      const units = payload?.units || [];
      setCatalogRoutes(routes);
      setCatalogUnits(units);
      if (driver?.unit_id && !selectedUnitId && units.some((u) => u.id === driver.unit_id)) {
        setSelectedUnitId(driver.unit_id);
      }
    } catch (error) {
      console.error('Error loading driver catalog:', error);
      toast({
        title: 'Error',
        description: 'No se pudo cargar el catálogo de rutas y unidades',
        variant: 'destructive',
      });
    } finally {
      setCatalogLoading(false);
    }
  };

  const handleStartSelfAssignment = async () => {
    if (!selectedUnitId || !selectedRouteId) {
      toast({
        title: 'Datos incompletos',
        description: 'Selecciona una unidad y una ruta para comenzar',
        variant: 'destructive',
      });
      return;
    }

    setStartingTrip(true);
    try {
      const { data: assignmentId, error } = await supabase.rpc('start_driver_self_assignment', {
        p_route_id: selectedRouteId,
        p_unit_id: selectedUnitId,
      });
      if (error || !assignmentId) throw error || new Error('No se obtuvo ID de viaje');

      setNewTripOpen(false);
      setSelectedRouteId('');
      toast({
        title: 'Recorrido iniciado',
        description: 'Activando seguimiento en vivo',
      });
      navigate(`/driver-app/trip/${assignmentId}`);
    } catch (error: any) {
      console.error('Error starting self assignment:', error);
      toast({
        title: 'No se pudo iniciar el viaje',
        description: error?.message || 'Intenta de nuevo',
        variant: 'destructive',
      });
    } finally {
      setStartingTrip(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background safe-area-top safe-area-bottom">
      {/* Header */}
      <header className="sticky top-0 z-10 bg-card border-b border-border px-4 py-3 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold">Hola, {driver?.name?.split(' ')[0]}</h1>
          <p className="text-sm text-muted-foreground">
            {format(new Date(), "EEEE d 'de' MMMM", { locale: es })}
          </p>
        </div>
        <Button variant="ghost" size="icon" onClick={handleSignOut}>
          <LogOut className="w-5 h-5" />
        </Button>
      </header>

      {/* Content */}
      <main className="p-4 space-y-4">
        <Button className="w-full h-12 text-base font-semibold gap-2" onClick={handleOpenNewTrip}>
          <Plus className="w-5 h-5" />
          Iniciar nuevo recorrido
        </Button>

        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Rutas de Hoy</h2>
          <Button 
            variant="outline" 
            size="sm"
            onClick={() => fetchAssignments(driver?.id || null)}
          >
            Actualizar
          </Button>
        </div>

        {assignments.length === 0 ? (
          <Card>
            <CardContent className="p-6 text-center">
              <MapPin className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
              <p className="text-muted-foreground">
                No tienes rutas asignadas para hoy
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Usa el botón "Iniciar nuevo recorrido" para elegir tu unidad y ruta
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {assignments.map((assignment) => (
              <Card 
                key={assignment.id} 
                className="cursor-pointer hover:bg-accent/50 transition-colors"
                onClick={() => handleTripClick(assignment.id)}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between">
                    <div className="space-y-1">
                      <CardTitle className="text-base">
                        {assignment.route?.name || 'Ruta sin nombre'}
                      </CardTitle>
                      <CardDescription className="flex items-center gap-1">
                        <Building2 className="w-3 h-3" />
                        {assignment.route?.client?.name || 'Sin cliente'}
                      </CardDescription>
                    </div>
                    {getStatusBadge(assignment)}
                  </div>
                </CardHeader>
                <CardContent className="pt-0">
                  <div className="flex items-center gap-4 text-sm text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Clock className="w-4 h-4" />
                      {assignment.start_time?.slice(0, 5) || '--:--'} - {assignment.end_time?.slice(0, 5) || '--:--'}
                    </span>
                  </div>
                  {assignment.actual_start_time && !assignment.actual_end_time && (
                    <p className="text-xs text-blue-600 dark:text-blue-400 mt-2">
                      Iniciado a las {format(new Date(assignment.actual_start_time), 'HH:mm')}
                    </p>
                  )}
                  {assignment.actual_end_time && (
                    <p className="text-xs text-green-600 dark:text-green-400 mt-2">
                      Finalizado a las {format(new Date(assignment.actual_end_time), 'HH:mm')}
                    </p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </main>

      <Dialog open={newTripOpen} onOpenChange={setNewTripOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bus className="w-5 h-5 text-primary" />
              Iniciar nuevo recorrido
            </DialogTitle>
            <DialogDescription>
              Elige tu unidad y la ruta del catálogo para iniciar el viaje y transmitir ubicación en vivo.
            </DialogDescription>
          </DialogHeader>

          {catalogLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
            </div>
          ) : (
            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <Label>Unidad / Camión</Label>
                <SearchableSelect
                  value={selectedUnitId}
                  onValueChange={setSelectedUnitId}
                  placeholder="Seleccionar unidad..."
                  searchPlaceholder="Buscar por número o placa..."
                  emptyMessage="No se encontraron unidades."
                  options={catalogUnits.map((u) => ({
                    value: u.id,
                    label: [u.plate_number, u.brand, u.model].filter(Boolean).join(' - '),
                  }))}
                />
              </div>

              <div className="space-y-2">
                <Label>Ruta</Label>
                <SearchableSelect
                  value={selectedRouteId}
                  onValueChange={setSelectedRouteId}
                  placeholder="Seleccionar ruta..."
                  searchPlaceholder="Buscar ruta o cliente..."
                  emptyMessage="No se encontraron rutas."
                  options={catalogRoutes.map((r) => ({
                    value: r.id,
                    label: r.client_name ? `${r.name} (${r.client_name})` : r.name,
                  }))}
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setNewTripOpen(false)} disabled={startingTrip}>
              Cancelar
            </Button>
            <Button
              onClick={handleStartSelfAssignment}
              disabled={catalogLoading || startingTrip || !selectedUnitId || !selectedRouteId}
            >
              {startingTrip ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Iniciando...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 mr-2" />
                  Comenzar viaje
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default DriverApp;
