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

export function calcularHibrido(catalogService, state) {
  const params = catalogService.getParametros() || {};
  const reglas = params.reglas_ingenieria || {};

  const consumoMensual = Number(state.consumo_mensual_kwh) || 75;
  const cobertura = (Number(state.cobertura_ongrid_pct) || 50) / 100;
  const hsp = Math.max(1, Number(state.hsp) || 4.5);
  const perdidasPct = Number(state.perdidas_pct) || 15;
  const factorEficiencia = Math.max(0.1, 1 - perdidasPct / 100);

  const potenciaCriticaW = Number(state.potencia_critica_w) || 600;
  const horasAutonomiaCritica = Number(state.horas_autonomia_critica) || 12;
  const factorInversorCritico = Number(reglas.factor_inversor_critico) || 1.25;
  const tensionSistemaV = Number(state.tension_sistema_v) || 48;

  const tipoBateria = normText(state.tipo_bateria || "LITIO");
  const dodDefault =
    reglas.dod_por_bateria?.[tipoBateria] !== undefined
      ? Math.round(Number(reglas.dod_por_bateria[tipoBateria]) * 100)
      : tipoBateria === "LITIO"
        ? 80
        : 50;
  const dodPct = Number(state.dod_pct) > 0 ? Number(state.dod_pct) : dodDefault;
  const dod = Math.min(0.95, Math.max(0.15, dodPct / 100));

  // 1. Potencia mínima del inversor híbrido por carga crítica
  const inversorMinKw = Number(
    ((potenciaCriticaW * factorInversorCritico) / 1000).toFixed(2)
  );

  // 2. Campo solar según consumo objetivo diario y paneles activos
  const energiaObjetivoDia = (consumoMensual * cobertura) / 30;
  const kwpRequerido = energiaObjetivoDia / (hsp * factorEficiencia);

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

  const panelSeleccionado =
    panelesCatalogo.find((p) => getPanelWp(p) >= 550) ||
    panelesCatalogo[0] ||
    null;

  const wpPanel = getPanelWp(panelSeleccionado) || 580;
  const vocPanel = Number(panelSeleccionado?.tec?.voc) || 0;
  const iscPanel = Number(panelSeleccionado?.tec?.isc) || 0;
  const vmpPanel = Number(panelSeleccionado?.tec?.vmp) || 0;
  const impPanel = Number(panelSeleccionado?.tec?.imp) || 0;

  const cantPaneles = Math.max(1, Math.ceil((kwpRequerido * 1000) / wpPanel));
  const potenciaPicoKw = Number(((cantPaneles * wpPanel) / 1000).toFixed(2));

  // 3. Selección de inversor híbrido activo
  const esTrifasico = normText(state.tension || "").includes("TRI");

  const inversoresHibridos = catalogService
    .getAllItems()
    .filter((it) => {
      if (it.activo === false || (Number(it.precio_venta_usd) || 0) <= 0) return false;
      const cat = normText(it.categoria);
      const tipo = normText(it.tec?.tipo);
      const desc = normText(`${it.modelo || ""} ${it.descripcion || ""}`);
      const esInv = cat.includes("EQUIPO") || cat.includes("INVERSOR") || desc.includes("INVERSOR");
      const esHib = tipo === "HIBRIDO" || desc.includes("HIBRID");
      const matchFase = esTrifasico
        ? desc.includes("3F") || desc.includes("TRIF")
        : !desc.includes("3F") && !desc.includes("TRIF");
      return esInv && esHib && matchFase;
    })
    .map((it) => ({ item: it, kw: getInversorKw(it) }))
    .filter((x) => x.kw > 0)
    .sort((a, b) => a.kw - b.kw);

  const potenciaRequeridaInv = Math.max(inversorMinKw, potenciaPicoKw * 0.8);
  const elegidoHib =
    inversoresHibridos.find((x) => x.kw >= potenciaRequeridaInv) ||
    inversoresHibridos[inversoresHibridos.length - 1] ||
    null;

  const inversorSeleccionado = elegidoHib?.item || null;

  // 4. Banco de baterías usando item.tec.tipo e item.tec.sist_tension
  const energiaCriticaKwh = (potenciaCriticaW * horasAutonomiaCritica) / 1000;
  const respaldoNocturnoKwh =
    energiaObjetivoDia * ((Number(state.respaldo_nocturno_pct) || 40) / 100);
  const energiaRespaldoObjetivo = Math.max(
    energiaCriticaKwh,
    respaldoNocturnoKwh
  );
  const energiaBancoRequeridaKwh = energiaRespaldoObjetivo / dod;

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
        costoTotal
      };
    })
    .filter((c) => c.compatible && c.kwhUnit > 0)
    .sort((a, b) => {
      if (a.paralelos !== b.paralelos) return a.paralelos - b.paralelos;
      return a.costoTotal - b.costoTotal;
    });

  const mejorBanco = bateriasCandidatas[0] || null;
  const bateriaSeleccionada = mejorBanco?.item || null;
  const unidadesEnSerie = mejorBanco?.enSerie || 1;
  const ramasParalelo = mejorBanco?.paralelos || 1;
  const cantBaterias = mejorBanco?.totalUnidades || 1;
  const kwhPorBateria = mejorBanco?.kwhUnit || 0;
  const capacidadBancoKwh = mejorBanco?.capacidadTotal || 0;
  const topologiaBanco = `${unidadesEnSerie}S${ramasParalelo}P (${tensionSistemaV}V)`;

  const items = [];
  if (panelSeleccionado) {
    items.push(
      buildItem(catalogService, panelSeleccionado.modelo, cantPaneles, `${wpPanel} Wp`)
    );
  }
  if (inversorSeleccionado) {
    items.push(
      buildItem(catalogService, inversorSeleccionado.modelo, 1, "Inversor Híbrido")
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

  const kitElec =
    catalogService.getKitReceta("HIBRIDO_TABLERO_ELEC") ||
    catalogService.getKitReceta("OFFGRID_TABLERO_ELEC_FULL");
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

  const generacionMensualKwh = Math.round(
    potenciaPicoKw * hsp * 30 * factorEficiencia
  );
  const autonomiaEstimadaHoras =
    potenciaCriticaW > 0
      ? Number(((capacidadBancoKwh * dod * 1000) / potenciaCriticaW).toFixed(1))
      : null;

  const totales = summarizeItems(items, state.dolar_ars);

  return {
    sistema: "HÍBRIDO",
    items,
    resumenTecnico: {
      potencia_pico_kwp: potenciaPicoKw,
      cantidad_paneles: cantPaneles,
      panel_modelo: panelSeleccionado?.modelo || null,
      panel_specs: {
        wp: wpPanel,
        voc: vocPanel,
        isc: iscPanel,
        vmp: vmpPanel,
        imp: impPanel
      },
      inversor_modelo: inversorSeleccionado?.modelo || null,
      inversor_min_critico_kw: inversorMinKw,
      tipo_bateria: tipoBateria,
      topologia_banco: topologiaBanco,
      capacidad_banco_kwh: capacidadBancoKwh,
      cantidad_baterias: cantBaterias,
      potencia_critica_w: potenciaCriticaW,
      autonomia_critica_estimada_hs: autonomiaEstimadaHoras,
      generacion_mensual_kwh: generacionMensualKwh
    },
    totales
  };
}
