import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { cerrarSesion, haySesion, obtenerUsuario } from '../utils/sesion';

const API_ACCESO = 'https://elrefugiocountryclub.com/api/api/users/mi-acceso';

const ProtectedRoute = ({ children }) => {
  const [isAuthenticated, setIsAuthenticated] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [mensajeBloqueo, setMensajeBloqueo] = useState(null);
  const location = useLocation();

  useEffect(() => {
    const checkAuth = () => {
      // Se exige usuario Y token: una sesión sin token no puede hablar con el
      // backend, así que vale lo mismo que no tener sesión.
      if (!haySesion()) {
        cerrarSesion();
        setIsAuthenticated(false);
        setIsLoading(false);
        return;
      }

      const user = obtenerUsuario();
      if (user?.id && user?.nombre) {
        setIsAuthenticated(true);
      } else {
        cerrarSesion();
        setIsAuthenticated(false);
      }
      setIsLoading(false);
    };

    // Clientes: si quedaron bloqueados por falta de pago con la app abierta,
    // se cierra la sesión y se manda al login con el motivo.
    const checkPago = async () => {
      const user = obtenerUsuario();
      if (!haySesion() || (user?.rol || 'cliente') !== 'cliente') return;
      try {
        const res = await fetch(API_ACCESO);
        if (!res.ok) return; // Si falla la consulta no se expulsa a nadie.
        const data = await res.json();
        if (data.bloqueado) {
          cerrarSesion();
          setMensajeBloqueo(data.mensaje || 'Tu acceso está suspendido por falta de pago.');
          setIsAuthenticated(false);
        }
      } catch {
        // Sin conexión: se deja seguir; el backend bloquea las reservas igualmente.
      }
    };

    // Verificar inmediatamente
    checkAuth();
    checkPago();

    // Escuchar cambios en sessionStorage (cuando se hace logout desde otra pestaña)
    const handleStorageChange = (e) => {
      if (e.key === 'user' || e.key === null) {
        console.log('Cambio en sessionStorage detectado');
        checkAuth();
      }
    };

    // Escuchar cuando la ventana vuelve a tener foco
    const handleFocus = () => {
      console.log('Ventana recuperó el foco, verificando autenticación');
      checkAuth();
      checkPago();
    };

    // Escuchar cambios de visibilidad de la página
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        console.log('Página visible, verificando autenticación');
        checkAuth();
      }
    };

    // Solución para navegadores: recargar si la página se muestra desde el historial y no hay sesión
    const handlePageShow = (event) => {
      if (!haySesion() && event.persisted) {
        // Si no hay sesión y la página viene del historial, recargar
        window.location.reload();
      }
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [location.pathname]);

  if (isLoading) {
    return (
      <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100vh',
        fontSize: '1.2rem',
        color: '#666',
        flexDirection: 'column',
        gap: '1rem'
      }}>
        <div>Verificando sesión...</div>
        <div style={{ fontSize: '0.9rem', color: '#999' }}>
          Ruta: {location.pathname}
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    // Forzar limpieza completa antes de redirigir
    cerrarSesion();
    return (
      <Navigate
        to={mensajeBloqueo ? '/login?acceso=pago' : '/login'}
        replace
        state={{ from: location.pathname, mensajeBloqueo }}
      />
    );
  }

  return children;
};

export default ProtectedRoute; 