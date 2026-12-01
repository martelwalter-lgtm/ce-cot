function buildItem(catalogService, modelo, cantidad, nota = "") {
  const item = catalogService.getItem(modelo);
  if (!item) {
    return {
      modelo,
      descripcion: `${modelo} (no encontrado en catálogo)`,
      categoria: "SIN_CLASIFICAR",
      cantidad,
      precio_venta_usd: 0,
      subtotal_usd: 0,
      iva: 0.21,
      iva105_usd: 0,
      iva21_usd: 0,
      total_usd: 0,
      nota
    };
  }

  const qty = Number(cantidad) || 0;
  const unit = Number(item.precio_venta_usd) || 0;
  const subtotal = Number((unit * qty).toFixed(2));
  const ivaRate = typeof item.iva === "number" ? item.iva : 0.21;
  const iva105 =
    Math.abs(ivaRate - 0.105) < 1e-6 ? Number((subtotal * 0.105).toFixed(2)) : 0;
  const iva21 =
    Math.abs(ivaRate - 0.21) < 1e-6 ? Number((subtotal * 0.21).toFixed(2)) : 0;
  const total = Number((subtotal + iva105 + iva21).toFixed(2));

  return {
    modelo: item.modelo,
    descripcion: item.descripcion_corta || item.descripcion,
    categoria: item.categoria,
    cantidad: qty,
    precio_venta_usd: unit,
    subtotal_usd: subtotal,
    iva: ivaRate,
    iva105_usd: iva105,
    iva21_usd: iva21,
    total_usd: total,
    nota
  };
}

function summarizeItems(items, dolarArs = 1625) {
  const netoUsd = Number(
    items.reduce((acc, it) => acc + (it.subtotal_usd || 0), 0).toFixed(2)
  );
  const iva105Usd = Number(
    items.reduce((acc, it) => acc + (it.iva105_usd || 0), 0).toFixed(2)
  );
  const iva21Usd = Number(
    items.reduce((acc, it) => acc + (it.iva21_usd || 0), 0).toFixed(2)
  );
  const totalUsd = Number((netoUsd + iva105Usd + iva21Usd).toFixed(2));
  const tc = Number(dolarArs) || 1;

  return {
    neto_usd: netoUsd,
    iva105_usd: iva105Usd,
    iva21_usd: iva21Usd,
    total_usd: totalUsd,
    total_ars: Math.round(totalUsd * tc),
    dolar_ars: tc
  };
}

function normText(val) {
  return String(val || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
}

function getBateriaTension(item) {
  const raw = String(
    item?.tec?.vdcbatt ?? item?.tec?.VdcBAT ?? item?.tec?.vdcbat ?? ""
  ).replace(/[^\d]/g, "");
  const v = Number(raw);
  return [12, 24, 48].includes(v) ? v : 0;
}

function getBateriaAh(item) {
  const tec = item?.tec || {};
  const directo = Number(tec.bat_ah || tec.batah || tec.ah || 0);
  if (directo > 0) return directo;

  const matchAh = String(item?.descripcion || item?.modelo || "").match(/(\d{2,3})\s*Ah?\b/i);
  return matchAh ? Number(matchAh[1]) : 0;
}

function getPanelWp(item) {
  const tec = item?.tec || {};
  const directo = Number(tec.wp || tec.WP || tec.potencia_w || 0);
  if (directo > 0) return directo;

  const matchW = String(item?.modelo || item?.descripcion || "").match(/(\d{3})\s*W(?:p)?\b/i);
  return matchW ? Number(matchW[1]) : 580;
}

function getInversorKw(item) {
  const tec = item?.tec || {};
  const directo = Number(tec.kw || tec.potencia_kw || tec.kvapico || 0);
  if (directo > 0) return directo;

  const matchKw = String(item?.modelo || item?.descripcion || "").match(/(\d+(?:[.,]\d+)?)\s*k?w\b/i);
  if (!matchKw) return 0;
  const val = Number(matchKw[1].replace(",", "."));
  return val >= 100 ? val / 1000 : val;
}

function getInversorVdc(item) {
  const raw = String(item?.tec?.vdcbatt || item?.tec?.vdcbat || item?.tec?.sist_tension || "").replace(/[^\d]/g, "");
  const v = Number(raw);
  if ([12, 24, 48].includes(v)) return v;

  const texto = normText(`${item?.modelo || ""} ${item?.descripcion || ""}`);
  if (/\b48\s*V\b/.test(texto)) return 48;
  if (/\b24\s*V\b/.test(texto)) return 24;
  if (/\b12\s*V\b/.test(texto)) return 12;
  return null;
}

export function calcularOffGrid(catalogService, state) {
  const params = catalogService.getParametros() || {};
  const reglas = params.reglas_ingenieria || {};

  const consumosManuales =
    Array.isArray(state.consumos) && state.consumos.length > 0 ? state.consumos : [];

  const simultaneidad = Number(state.factor_simultaneidad) || 0.8;
  const diasAutonomia = Math.max(1, Number(state.dias_autonomia) || 1);
  const hsp = Math.max(1, Number(state.hsp) || 4.5);
  const perdidasFactor = Math.max(
    0.5,
    1 - Math.min(0.5, Math.max(0, (Number(state.perdidas_pct) ?? 15) / 100))
  );
  const rendimiento = Number(reglas.rendimiento_trabajo_offgrid) || 0.8;
  const tensionSistemaV = Number(state.tension_sistema_v) || 48;

  const energiaBrutaWh = consumosManuales.reduce((acc, c) => {
    return acc + (Number(c.cantidad) || 0) * (Number(c.potencia_w) || 0) * (Number(c.horas_dia) || 0);
  }, 0);

  const potenciaTotalW = consumosManuales.reduce((acc, c) => {
    return acc + (Number(c.cantidad) || 0) * (Number(c.potencia_w) || 0);
  }, 0);

  const consumoMensualInputKwh = Number(state.consumo_mensual_kwh) || 0;
  const energiaPorConsumosKwh = Number(((energiaBrutaWh * simultaneidad) / 1000).toFixed(2));
  const energiaDiariaKwh =
    energiaPorConsumosKwh > 0
      ? energiaPorConsumosKwh
      : Number(((consumoMensualInputKwh / 30) * simultaneidad).toFixed(2));

  const potenciaSimultaneaKw =
    potenciaTotalW > 0
      ? Number(((potenciaTotalW * simultaneidad) / 1000).toFixed(2))
      : Number(Math.max(1, energiaDiariaKwh / 4).toFixed(2));

  // 1. Selección de inversor Off-Grid compatible con tensionSistemaV
  const factorPico = Number(reglas.factor_inversor_critico) || 1.25;
  const potRequeridaKw = Math.max(
    potenciaSimultaneaKw * factorPico,
    tensionSistemaV >= 24 ? 3 : 1
  );

  const inversoresActivos = catalogService
    .getAllItems()
    .filter((it) => {
      if (it.activo === false || (Number(it.precio_venta_usd) || 0) <= 0) return false;
      const cat = normText(it.categoria);
      const tipo = normText(it.tec?.tipo);
      const desc = normText(`${it.modelo || ""} ${it.descripcion || ""}`);
      const esInversor =
        cat.includes("EQUIPO") ||
        cat.includes("INVERSOR") ||
        desc.includes("INVERSOR") ||
        tipo === "OFFGRID";
      if (!esInversor) return false;

      const vdc = getInversorVdc(it);
      return vdc === null || vdc === tensionSistemaV;
    })
    .map((it) => ({ item: it, kw: getInversorKw(it) }))
    .filter((x) => x.kw > 0)
    .sort((a, b) => a.kw - b.kw);

  const elegidoObj =
    inversoresActivos.find((x) => x.kw >= potRequeridaKw) ||
    inversoresActivos[inversoresActivos.length - 1] ||
    null;

  const inversorSeleccionado = elegidoObj?.item || null;
  const potInversorKw =
    elegidoObj?.kw || Math.max(potRequeridaKw, Math.ceil(potenciaSimultaneaKw));

  // 2. Selección de batería usando item.tec.tipo y VdcBAT
  const tipoBateria = normText(state.tipo_bateria || "LITIO");
  const dodDefault =
    reglas.dod_por_bateria?.[tipoBateria] !== undefined
      ? Math.round(Number(reglas.dod_por_bateria[tipoBateria]) * 100)
      : tipoBateria === "LITIO"
        ? 80
        : 50;
  const dodPct = Number(state.dod_pct) > 0 ? Number(state.dod_pct) : dodDefault;
  const dod = Math.min(0.95, Math.max(0.15, dodPct / 100));

  const energiaBancoRequeridaKwh =
    (energiaDiariaKwh * diasAutonomia) / (dod * rendimiento);

  const minAhPorInversor =
    tipoBateria === "LITIO" ? 0 : Math.round(((potInversorKw * 1000) / tensionSistemaV) * 1.0);

  const bateriasCandidatas = catalogService
    .getAllItems()
    .filter((it) => {
      if (it.activo === false || (Number(it.precio_venta_usd) || 0) <= 0) return false;
      if (normText(it.categoria) !== "BATERIAS") return false;
      return normText(it.tec?.tipo) === tipoBateria;
    })
    .map((it) => {
      const vBat = getBateriaTension(it);
      const compatible = vBat > 0 && tensionSistemaV % vBat === 0;
      const enSerie = compatible ? Math.max(1, Math.round(tensionSistemaV / vBat)) : 1;
      const ah = getBateriaAh(it);
      const kwhUnit =
        Number(it.tec?.energiakwh || it.tec?.kwh) ||
        (ah > 0 ? (vBat * ah) / 1000 : 0);

      const minUnidades =
        kwhUnit > 0 ? Math.max(1, Math.ceil(energiaBancoRequeridaKwh / kwhUnit)) : 1;
      const paralelos = Math.max(1, Math.ceil(minUnidades / enSerie));
      const totalUnidades = enSerie * paralelos;
      const capacidadTotal = Number((totalUnidades * kwhUnit).toFixed(2));
      const ahTotalesBanco = ah * paralelos;
      const cumpleCorrienteInv = ahTotalesBanco >= minAhPorInversor;
      const costoTotal = totalUnidades * (Number(it.precio_venta_usd) || 0);

      return {
        item: it,
        compatible,
        vBat,
        enSerie,
        paralelos,
        totalUnidades,
        kwhUnit,
        capacidadTotal,
        cumpleCorrienteInv,
        costoTotal
      };
    })
    .filter((c) => c.compatible && c.kwhUnit > 0)
    .sort((a, b) => {
      if (a.cumpleCorrienteInv !== b.cumpleCorrienteInv) {
        return a.cumpleCorrienteInv ? -1 : 1;
      }
      if (a.paralelos !== b.paralelos) return a.paralelos - b.paralelos;
      return a.costoTotal - b.costoTotal;
    });
console.log(bateriasCandidatas.map(c => ({ modelo: c.item.modelo, vBat: c.vBat, ah: getBateriaAh(c.item), kwhUnit: c.kwhUnit, totalUnidades: c.totalUnidades, capacidadTotal: c.capacidadTotal, cumpleCorrienteInv: c.cumpleCorrienteInv, costoTotal: c.costoTotal })))
  const mejorBanco = bateriasCandidatas[0] || null;
  const bateriaSeleccionada = mejorBanco?.item || null;
  const unidadesEnSerie = mejorBanco?.enSerie || 1;
  const ramasParalelo = mejorBanco?.paralelos || 1;
  const cantBaterias = mejorBanco?.totalUnidades || 1;
  const kwhPorBateria = mejorBanco?.kwhUnit || 0;
  const capacidadBancoKwh = mejorBanco?.capacidadTotal || 0;
  const topologiaBanco = `${unidadesEnSerie}S${ramasParalelo}P (${tensionSistemaV}V)`;

  // 3. Dimensionamiento solar desde paneles activos
  const panelesActivos =
    typeof catalogService.getPanelesActivos === "function"
      ? catalogService.getPanelesActivos()
      : [];

  const panelesCatalogo = (
    panelesActivos.length > 0 ? panelesActivos : catalogService.getAllItems()
  )
    .filter((it) => {
      return (
        normText(it.categoria).includes("PANEL") &&
        it.activo !== false &&
        (Number(it.precio_venta_usd) || 0) > 0
      );
    })
    .sort((a, b) => getPanelWp(b) - getPanelWp(a));

  const panelSeleccionado = panelesCatalogo[0] || null;
  const wpPanel = getPanelWp(panelSeleccionado) || 580;
  const kwpRequerido = energiaDiariaKwh / (rendimiento * perdidasFactor) / hsp;
  const cantPaneles = Math.max(1, Math.ceil((kwpRequerido * 1000) / wpPanel));
  const potenciaPicoKw = Number(((cantPaneles * wpPanel) / 1000).toFixed(2));

  const alertaDescarga =
    capacidadBancoKwh > 0 && potInversorKw > 0.5 * capacidadBancoKwh
      ? `Potencia de inversor (${potInversorKw} kW) supera el 50% de la capacidad del banco (${capacidadBancoKwh} kWh): considerar ampliar baterías o moderar picos.`
      : null;

  const items = [];
  if (panelSeleccionado) {
    items.push(
      buildItem(catalogService, panelSeleccionado.modelo, cantPaneles, `${wpPanel} Wp`)
    );
  }
  if (bateriaSeleccionada) {
    items.push(
      buildItem(
        catalogService,
        bateriaSeleccionada.modelo,
        cantBaterias,
        `${tipoBateria} · ${topologiaBanco} · ${kwhPorBateria} kWh c/u`
      )
    );
  }
  if (inversorSeleccionado) {
    items.push(
      buildItem(
        catalogService,
        inversorSeleccionado.modelo,
        1,
        `Sistema Off-Grid ${tensionSistemaV}V`
      )
    );
  }

  const kitElec = catalogService.getKitReceta("OFFGRID_TABLERO_ELEC_FULL");
  if (kitElec) {
    for (const comp of kitElec.items) {
      items.push(buildItem(catalogService, comp.item, comp.cantidad, kitElec.kit));
    }
  }

  if (!state.solo_materiales) {
    const tipoInst = normText(state.tipo_instalacion_paneles || "TECHO");
    const kitMo = tipoInst === "SUELO" ? "MO_ESTRU_SUELO_xP" : "MO_ESTRU_TECHO_CxP";
    if (catalogService.getKitReceta(kitMo)) {
      for (const comp of catalogService.getKitReceta(kitMo).items) {
        const qty = comp.por_panel ? comp.cantidad * cantPaneles : comp.cantidad;
        items.push(buildItem(catalogService, comp.item, qty, kitMo));
      }
    }

    const kms = Number(state.kms_ubicacion) || 0;
    const factorKm = Number(reglas.factor_viaticos_km) || 0.8;
    if (kms > 0 && catalogService.getItem("VIATICOS_KM")) {
      items.push(
        buildItem(
          catalogService,
          "VIATICOS_KM",
          Number((kms * factorKm).toFixed(1)),
          `${kms} km`
        )
      );
    }
  }

  const totales = summarizeItems(items, state.dolar_ars);

  return {
    sistema: "OFF-GRID",
    items,
    resumenTecnico: {
      energia_diaria_kwh: energiaDiariaKwh,
      potencia_simultanea_kw: potenciaSimultaneaKw,
      dias_autonomia: diasAutonomia,
      tipo_bateria: tipoBateria,
      topologia_banco: topologiaBanco,
      dod_pct: dodPct,
      capacidad_banco_kwh: capacidadBancoKwh,
      cantidad_baterias: cantBaterias,
      potencia_pico_kwp: potenciaPicoKw,
      cantidad_paneles: cantPaneles,
      inversor_modelo: inversorSeleccionado?.modelo || null,
      alerta_descarga_bateria: alertaDescarga
    },
    totales
  };
}
