# Manual de Arquitectura y Lógica — Cotizador Solar Campo Energía

## 1. Visión General de la Arquitectura
La aplicación es una **Single Page Application (SPA) modular construida en JavaScript puro (ES Modules)**, alojada en GitHub Pages (`martelwalter-lgtm/ce-cot`), sin necesidad de servidor backend ni frameworks pesados.

Su diseño separa estrictamente **cuatro capas**:
1. **Capa de Datos (Backend en la nube + respaldo local):** Google Sheets (`Maestra_Precios`) actúa como única fuente de verdad para precios, márgenes, reglas de ingeniería y composición de kits, complementada por archivos JSON estáticos de respaldo en `data/`.
2. **Capa de Servicios y Estado:** Gestiona la descarga/parseo del catálogo (`catalog-service.js`) y la persistencia de los parámetros ingresados por el usuario en `localStorage` (`state.js`).
3. **Capa de Motores de Cálculo (Lógica de Negocio):** Cuatro motores independientes (`ongrid.js`, `offgrid.js`, `hibrido.js`, `manual.js`) reciben el catálogo y el estado actual para dimensionar equipos y calcular costos e impuestos.
4. **Capa de Presentación (UI e Impresión):** Renderiza el formulario dinámico, los indicadores clave (KPIs), la tabla de presupuesto y aplica estilos específicos `@media print` para emitir cotizaciones limpias en PDF.

---

## 2. Estructura de Carpetas y Archivos del Repositorio

```text
ce-cot/
├── index.html                      # Estructura DOM principal, tabla de presupuesto y estilos @media print
├── assets/
│   ├── img/                        # Logos institucionales y recursos gráficos
│   └── styles/
│       └── theme.css               # Identidad visual (#000000, #FFFFFF, #00B800), layout responsivo y grillas
├── data/
│   ├── catalogo_ce.json            # Respaldo local de ítems, costos y márgenes por proveedor
│   ├── kits_y_mo.json              # Recetas de tableros, estructuras, protecciones y mano de obra
│   └── parametros_ingenieria.json  # Valores por defecto del Selector, HSP, DoD y reglas eléctricas
├── js/
│   ├── app.js                      # Orquestador principal: conecta eventos de UI, estado, catálogo y motores
│   ├── state.js                    # Gestión del estado de la sesión y persistencia en localStorage
│   ├── catalog-service.js          # Carga y normalización de CSV desde Google Sheets, JSON locales y dólar BNA
│   └── engines/
│       ├── ongrid.js               # Motor On-Grid (cobertura, strings, MPPT, ahorro y ROI)
│       ├── offgrid.js              # Motor Off-Grid (autonomía, banco de baterías, inversor y protecciones)
│       ├── hibrido.js              # Motor Híbrido (respaldo de cargas críticas / nocturno + litio)
│       └── manual.js               # Cotizador Manual / Kits (armado a medida con buscador en vivo)
├── tools/
│   └── sync_from_excel.py          # Utilidad para regenerar archivos JSON desde planillas Excel
└── docs/
    └── manual-arquitectura.md      # Documentación técnica de arquitectura y reglas de cálculo
