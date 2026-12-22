// server/index.js
import express from "express";
import cors from "cors";
import db from "./db.js"; // db.js al mismo nivel que server
import os from "os";
import { firmarToken } from "./auth.js";

// Importar rutas
import instructorRoutes from "../routes/instructor.js";
import reservasRoutes from "../routes/reservas_new.js";
import horariosRoutes from "../routes/horarios.js";
import usersRoutes from "../routes/users_new.js";
import emailRoutes from "../routes/email.js";
import caballosRoutes from "../routes/caballos.js";
import instructorasRoutes from "../routes/instructoras.js";
import reservasAdminRoutes from "../routes/reservas_admin.js";
import descansosRoutes from "../routes/descansos.js";
import bloqueosRoutes from "../routes/bloqueos.js";
import metricasRoutes from "../routes/metricas.js";
import finanzasRoutes from "../routes/finanzas.js";
import historialRoutes from "../routes/historial.js";
import { bloqueoPorPago, revisarInactivoPorPago, registrarBloqueosDelDia } from "./bloqueoPagos.js";
import { enviarRecordatorios2h } from "../jobs/recordatorios.js";

console.log("✅ Rutas importadas correctamente");

const app = express();
const PORT = 3001;

// ========================
// Middlewares
// ========================
app.use(
  cors({
    origin: true, // Permitir todas las conexiones en desarrollo
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    credentials: true,
  })
);
app.use(express.json());

// ========================
// Ruta de prueba
// ========================
app.get("/", (req, res) => {
  res.send("Servidor backend corriendo 🚀");
});

// ========================
// Login actualizado
// ========================
app.post("/api/login", async (req, res) => {
  const { username, contrasena } = req.body;

  if (!username || !contrasena) {
    return res.status(400).json({ error: "Faltan datos de acceso" });
  }

  try {
    const [rows] = await db.query(
      "SELECT * FROM usuarios WHERE username = ? AND contrasena = ?",
      [username, contrasena]
    );

    if (rows.length === 0) {
      return res.status(401).json({ message: "❌ Usuario o contraseña incorrectos" });
    }

    const user = rows[0];
    let estado = (user.estatus || "").toLowerCase();

    // Cliente inactivo por el bloqueo automático de pago (no por el personal):
    // si ya pagó se reactiva aquí mismo; si no, se le explica el motivo.
    if (estado === "inactivo") {
      const porPago = await revisarInactivoPorPago(user);
      if (porPago?.reactivado) {
        estado = "activo";
        user.estatus = "activo";
      } else if (porPago?.mensaje) {
        return res.status(403).json({
          mensaje: porPago.mensaje,
          codigo: "PAGO_VENCIDO",
          corte: porPago.corte,
          estatus: user.estatus,
        });
      }
    }

    // SOLO los usuarios ACTIVOS pueden iniciar sesión.
    // Para cualquier otro estado (inactivo, bloqueado, pendiente, etc.) NO se
    // devuelve sesión (sin objeto `user`), de modo que no puedan ingresar.
    if (estado === "activo") {
      // Clientes: bloqueo automático desde el día de corte si no hay pago nuevo.
      const bloqueo = await bloqueoPorPago(user);
      if (bloqueo) {
        return res.status(403).json({
          mensaje: bloqueo.mensaje,
          codigo: "PAGO_VENCIDO",
          corte: bloqueo.corte,
          estatus: "inactivo",
        });
      }

      return res.json({
        mensaje: "✅ Login correcto",
        // Token de sesión: el frontend lo envía en Authorization: Bearer <token>
        // y el backend lo exige en las rutas de gestión de usuarios.
        token: firmarToken(user),
        user: {
          id: user.id,
          nombre: user.nombre,
          rol: user.rol || "cliente",
          estatus: user.estatus,
          tipo_nivel: user.tipo_nivel,
          tipo_cliente: user.tipo_cliente,
        },
      });
    }

    const mensajesPorEstado = {
      inactivo: "⚠️ Tu cuenta está inactiva. Comunícate con el administrador.",
      bloqueado: "🚫 Tu cuenta está bloqueada y no puedes iniciar sesión.",
      pendiente: "⏳ Tu cuenta tiene pagos pendientes y no puedes iniciar sesión.",
    };

    return res.status(403).json({
      mensaje: mensajesPorEstado[estado] || "❌ Tu cuenta no está activa. No puedes iniciar sesión.",
      estatus: user.estatus,
    });
  } catch (err) {
    console.error("❌ Error en login:", err);
    return res.status(500).json({ error: "Error interno del servidor" });
  }
});

// ========================
// Montar rutas
// ========================
console.log("🔧 Montando rutas...");
app.use("/api/instructor", instructorRoutes);
app.use(
  "/api/reservas",
  (req, res, next) => {
    console.log(`📍 Ruta reservas: ${req.method} ${req.originalUrl}`);
    next();
  },
  reservasRoutes
);
app.use("/api/horarios", horariosRoutes);
app.use("/api/users", usersRoutes);
app.use("/api/email", emailRoutes);
app.use("/api/caballos", caballosRoutes);
app.use("/api/instructoras", instructorasRoutes);
app.use("/api/reservas-admin", reservasAdminRoutes);
app.use("/api/reservas", reservasRoutes);
app.use("/api/descansos", descansosRoutes);
app.use("/api/bloqueos", bloqueosRoutes);
app.use("/api/metricas", metricasRoutes);
app.use("/api/finanzas", finanzasRoutes);
app.use("/api/historial", historialRoutes);

// ========================
// Manejo de errores
// ========================
app.use((req, res) => {
  res.status(404).json({ error: "Ruta no encontrada" });
});

app.use((err, req, res, next) => {
  console.error("Error global:", err);
  res.status(500).json({ error: "Error en el servidor" });
});

// ========================
// Job periódico: auto-completar reservas pasadas (+30 min)
// ========================
async function autoCompletarReservasPasadas() {
  try {
    const [result] = await db.query(`
      UPDATE reservas
      SET estatus = 'completada'
      WHERE estatus IN ('pendiente', 'confirmada')
        AND TIMESTAMP(fecha, hora_fin) < DATE_SUB(NOW(), INTERVAL 30 MINUTE)
    `);
    if (result.affectedRows > 0) {
      console.log(`🕐 Auto-completar: ${result.affectedRows} reserva(s) marcadas como completadas`);
    }
  } catch (err) {
    console.error('❌ Error en auto-completar reservas:', err.message);
  }
}

// Tareas automáticas. Con DESACTIVAR_TAREAS=1 (solo en el .env local) no se
// ejecutan: la base de datos es la de producción y, sin correo real, los
// recordatorios quedarían marcados como enviados sin llegar a los clientes.
if (process.env.DESACTIVAR_TAREAS === "1") {
  console.log("⏸️  Tareas automáticas desactivadas (DESACTIVAR_TAREAS=1)");
} else {
  // Auto-completar reservas: al arrancar y luego cada 30 minutos
  autoCompletarReservasPasadas();
  setInterval(autoCompletarReservasPasadas, 30 * 60 * 1000);

  // Recordatorios ~2h antes de cada clase: ejecutar al arrancar y cada 10 minutos.
  enviarRecordatorios2h();
  setInterval(enviarRecordatorios2h, 10 * 60 * 1000);

  // Bloqueos por falta de pago: registrar en historial al arrancar y cada 30 minutos
  // (una vez por cliente y fecha de corte).
  registrarBloqueosDelDia();
  setInterval(registrarBloqueosDelDia, 30 * 60 * 1000);
}

// ========================
// Iniciar servidor
// ========================
app.listen(PORT, '0.0.0.0', () => {
  // Obtener la IP de red
  const networkInterfaces = os.networkInterfaces();
  let networkIP = 'No disponible';
  
  for (const interfaceName in networkInterfaces) {
    const interfaces = networkInterfaces[interfaceName];
    for (const iface of interfaces) {
      if (iface.family === 'IPv4' && !iface.internal) {
        networkIP = iface.address;
        break;
      }
    }
    if (networkIP !== 'No disponible') break;
  }

  console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);
  console.log(`🌐 Network: http://${networkIP}:${PORT}`);
});
