const API_BASE = "https://smarttransport.online/magnitogorsk/php/apiRequest.php";
const API_TOKEN = "11111111-50b3-4fec-b922-8a50a1d38366";
const REGION_ID = 74004;
const WUID = 518062000668;
const VEHICLE_REFRESH_MS = 8000;
const VEHICLE_ANIMATION_MS = 7000;
const VEHICLE_ROUTE_BATCH_SIZE = 20;
const SNAP_DISTANCE_METERS = 2200;
const HIDDEN_GENERAL_STOP_IDS = new Set([22, 76]);
const CITY_CENTER = [53.407163, 58.980291];
const CITY_BOUNDS = [
  [53.333, 58.879],
  [53.462, 59.053],
];
const FALLBACK_ROUTE_IDS = [
  1, 3, 5, 7, 9, 11, 12, 14, 21, 22, 23, 25, 10001, 10002, 10004, 10006,
  10007, 10009, 10011, 10013, 10017, 10021, 10023, 10024, 10026, 10029,
  10031, 10032, 10035, 10037, 10039, 10040, 10041, 10042, 10043, 10045,
  10046, 10047, 10051, 10053, 10055, 10057, 10058, 10060, 10061, 10063,
  10067, 10069, 10070, 10080, 10082, 10083, 10091, 10094, 10097, 10099,
  10100, 10101, 10103, 10106, 10107, 10126,
];

const STOP_PRESETS = {
  drama: {
    label: "Драмтеатр",
    subtitle: "две платформы слева от перекрёстка",
    stationIds: [36, 97],
    center: [53.41142, 58.98382],
    zoom: 18,
  },
  green: {
    label: "Зелёная Долина",
    subtitle: "две остановки посёлка Зелёная Долина",
    stationIds: [129, 117],
    center: [53.40282, 58.92497],
    zoom: 18,
  },
  nezhny: {
    label: "Нежный",
    stationIds: [131],
    center: [53.392914, 58.917531],
    zoom: 16,
  },
  "nezhny-village": {
    label: "Посёлок Нежный",
    stationIds: [131],
    center: [53.392914, 58.917531],
    zoom: 17,
  },
};

const state = {
  map: null,
  vehicleLayer: null,
  stopLayer: null,
  selectedStopLayer: null,
  routeIds: FALLBACK_ROUTE_IDS,
  routesById: new Map(),
  stopsById: new Map(),
  vehiclesById: new Map(),
  vehicleMarkers: new Map(),
  vehicleAnimations: new Map(),
  vehicleAnimationFrame: null,
  vehicleRefreshInFlight: false,
  stopMarkers: new Map(),
  selectedVehicleId: null,
  selectedPresetKey: null,
  selectedStop: null,
  forecasts: [],
  stationRoutes: [],
  stationDirections: [],
  lastVehicleRefresh: null,
};

const els = {
  statusText: document.querySelector("#statusText"),
  selectedStopName: document.querySelector("#selectedStopName"),
  selectedStopDescription: document.querySelector("#selectedStopDescription"),
  stationDirections: document.querySelector("#stationDirections"),
  forecastList: document.querySelector("#forecastList"),
  forecastCount: document.querySelector("#forecastCount"),
  routesList: document.querySelector("#routesList"),
  routesCount: document.querySelector("#routesCount"),
  nearbyList: document.querySelector("#nearbyList"),
  vehiclesCount: document.querySelector("#vehiclesCount"),
  refreshBtn: document.querySelector("#refreshBtn"),
  fitCityBtn: document.querySelector("#fitCityBtn"),
};

function init() {
  state.map = L.map("map", {
    zoomControl: false,
    minZoom: 10,
    maxZoom: 19,
  }).setView(CITY_CENTER, 12);

  L.control.zoom({ position: "bottomleft" }).addTo(state.map);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(state.map);

  state.stopLayer = L.layerGroup().addTo(state.map);
  state.selectedStopLayer = L.layerGroup().addTo(state.map);
  state.vehicleLayer = L.layerGroup().addTo(state.map);
  window.transportMap = state.map;
  scheduleMapResize();

  document.querySelectorAll(".stop-chip").forEach((button) => {
    button.addEventListener("click", () => focusPreset(button.dataset.preset));
  });
  els.refreshBtn.addEventListener("click", () => refreshVehicles(true));
  els.fitCityBtn.addEventListener("click", () => state.map.fitBounds(CITY_BOUNDS, { padding: [24, 24] }));

  loadInitialData();
  setInterval(() => refreshVehicles(false), VEHICLE_REFRESH_MS);
}

async function loadInitialData() {
  try {
    setStatus("Загружаем маршруты и остановки...");
    await Promise.all([loadRoutes(), loadStops()]);
    renderStopMarkers();
    await refreshVehicles(true);
    focusPreset("drama");
  } catch (error) {
    console.error(error);
    setStatus("Ошибка загрузки данных");
    els.forecastList.innerHTML = `<div class="error-state">Не удалось подключиться к транспортному API.</div>`;
  }
}

async function callSmartTransport(command, data = {}) {
  const payload = {
    t: API_TOKEN,
    ct: 26,
    cd: command,
    reg: REGION_ID,
    w: -1,
    data: {
      wuid: WUID,
      ...data,
    },
  };

  const response = await fetch(`${API_BASE}?${command}`, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const json = await response.json();
  if (json.r !== "ok") {
    throw new Error(`API ${command} returned ${json.r}`);
  }

  return json.data;
}

async function loadRoutes() {
  const routes = await callSmartTransport("getRoutes.php");
  state.routesById = new Map(routes.map((route) => [Number(route.id), route]));
  state.routeIds = routes.map((route) => Number(route.id)).filter(Number.isFinite);
}

async function loadStops() {
  const stops = await callSmartTransport("getStations.php", { q: "" });
  state.stopsById = new Map(stops.map((stop) => [Number(stop.id), stop]));
}

async function refreshVehicles(forceStatus) {
  if (state.vehicleRefreshInFlight) {
    return;
  }

  state.vehicleRefreshInFlight = true;
  if (forceStatus) {
    setStatus("Обновляем транспорт...");
  }

  try {
    const data = await loadVehicleAnimations(state.routeIds.length ? state.routeIds : FALLBACK_ROUTE_IDS);
    const vehicles = data.anims
      .filter((vehicle) => Number.isFinite(vehicle.lat) && Number.isFinite(vehicle.lng))
      .map(normalizeVehicle);

    state.vehiclesById = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]));
    state.lastVehicleRefresh = new Date();
    updateVehicleMarkers(vehicles);
    renderNearbyVehicles();

    if (state.selectedStop) {
      renderForecastList();
      renderRouteList();
    }

    const partialStatus = data.failedRouteIds.length ? ` · ${data.failedRouteIds.length} маршрутов без ответа` : "";
    setStatus(`${vehicles.length} машин на линии · live ${formatTime(state.lastVehicleRefresh)}${partialStatus}`);
  } catch (error) {
    console.error(error);
    if (forceStatus) {
      setStatus("Не удалось обновить транспорт");
    }
  } finally {
    state.vehicleRefreshInFlight = false;
  }
}

async function loadVehicleAnimations(routeIds) {
  const ids = uniqueRouteIds(routeIds);
  const result = { anims: [], failedRouteIds: [] };

  for (let index = 0; index < ids.length; index += VEHICLE_ROUTE_BATCH_SIZE) {
    const batch = ids.slice(index, index + VEHICLE_ROUTE_BATCH_SIZE);
    const batchResult = await loadVehicleAnimationBatch(batch);
    result.anims.push(...batchResult.anims);
    result.failedRouteIds.push(...batchResult.failedRouteIds);
  }

  if (!result.anims.length && result.failedRouteIds.length === ids.length) {
    throw new Error("Vehicle API failed for every route batch");
  }

  return result;
}

async function loadVehicleAnimationBatch(routeIds) {
  try {
    const data = await callSmartTransport("getVehiclesAnimation.php", {
      rids: routeIds.join(","),
      curk: 0,
    });

    return {
      anims: Array.isArray(data.anims) ? data.anims : [],
      failedRouteIds: [],
    };
  } catch (error) {
    if (routeIds.length === 1) {
      console.warn(`Не удалось обновить маршрут ${routeIds[0]}`, error);
      return { anims: [], failedRouteIds: routeIds };
    }

    const middle = Math.ceil(routeIds.length / 2);
    const left = await loadVehicleAnimationBatch(routeIds.slice(0, middle));
    const right = await loadVehicleAnimationBatch(routeIds.slice(middle));

    return {
      anims: [...left.anims, ...right.anims],
      failedRouteIds: [...left.failedRouteIds, ...right.failedRouteIds],
    };
  }
}

function uniqueRouteIds(routeIds) {
  return Array.from(new Set(routeIds.map(Number).filter(Number.isFinite)));
}

function normalizeVehicle(vehicle) {
  const route = state.routesById.get(Number(vehicle.rid)) || state.routesById.get(Number(vehicle.srid));
  const isTram = vehicle.rtype === "Тм" || route?.routeTypeId === 4;
  const id = String(vehicle.deviceCode || vehicle.gosNum || vehicle.key);

  return {
    ...vehicle,
    id,
    routeId: Number(vehicle.rid),
    routeType: isTram ? "tram" : "bus",
    routeLabel: vehicle.rnum || route?.number || "?",
    routeName: route?.shortName || `${isTram ? "Тм" : "А"}-${vehicle.rnum || "?"}`,
    navDate: parseSmartDate(vehicle.navTime),
  };
}

function updateVehicleMarkers(vehicles) {
  const seen = new Set();

  vehicles.forEach((vehicle) => {
    seen.add(vehicle.id);
    const marker = state.vehicleMarkers.get(vehicle.id);

    if (!marker) {
      const newMarker = L.marker([vehicle.lat, vehicle.lng], {
        icon: createVehicleIcon(vehicle, vehicle.id === state.selectedVehicleId),
        keyboard: false,
      });
      newMarker.bindPopup(renderVehiclePopup(vehicle), { className: "vehicle-popup" });
      newMarker.on("click", () => selectVehicle(vehicle.id));
      newMarker.addTo(state.vehicleLayer);
      state.vehicleMarkers.set(vehicle.id, newMarker);
      return;
    }

    marker.setIcon(createVehicleIcon(vehicle, vehicle.id === state.selectedVehicleId));
    marker.setPopupContent(renderVehiclePopup(vehicle));
    animateVehicleMarker(marker, vehicle);
  });

  Array.from(state.vehicleMarkers.keys()).forEach((vehicleId) => {
    if (seen.has(vehicleId)) {
      return;
    }

    state.vehicleAnimations.delete(vehicleId);
    state.vehicleMarkers.get(vehicleId)?.remove();
    state.vehicleMarkers.delete(vehicleId);
  });

  startVehicleAnimationLoop();
}

function refreshVehicleMarkerIcons() {
  state.vehicleMarkers.forEach((marker, vehicleId) => {
    const vehicle = state.vehiclesById.get(vehicleId);
    if (!vehicle) {
      return;
    }

    marker.setIcon(createVehicleIcon(vehicle, vehicle.id === state.selectedVehicleId));
    marker.setPopupContent(renderVehiclePopup(vehicle));
  });
}

function animateVehicleMarker(marker, vehicle) {
  const current = marker.getLatLng();
  const targets = buildVehiclePath(vehicle);
  const firstTarget = targets[0];
  const distance = distanceMeters(current.lat, current.lng, firstTarget.lat, firstTarget.lng);

  if (vehicle.bigJump || distance > SNAP_DISTANCE_METERS || targets.length === 1 && Number(vehicle.speed) === 0) {
    marker.setLatLng(firstTarget);
    state.vehicleAnimations.delete(vehicle.id);
    return;
  }

  const path = [{ lat: current.lat, lng: current.lng }, ...targets];
  state.vehicleAnimations.set(vehicle.id, {
    marker,
    path,
    lengths: measurePath(path),
    startedAt: performance.now(),
    duration: VEHICLE_ANIMATION_MS,
  });
}

function buildVehiclePath(vehicle) {
  return [{ lat: vehicle.lat, lng: vehicle.lng }];
}

function startVehicleAnimationLoop() {
  if (state.vehicleAnimationFrame !== null) {
    return;
  }

  const tick = (now) => {
    state.vehicleAnimations.forEach((animation, vehicleId) => {
      const progress = Math.min(1, (now - animation.startedAt) / animation.duration);
      animation.marker.setLatLng(pointAtProgress(animation.path, animation.lengths, progress));

      if (progress >= 1) {
        state.vehicleAnimations.delete(vehicleId);
      }
    });

    if (state.vehicleAnimations.size > 0) {
      state.vehicleAnimationFrame = window.requestAnimationFrame(tick);
    } else {
      state.vehicleAnimationFrame = null;
    }
  };

  state.vehicleAnimationFrame = window.requestAnimationFrame(tick);
}

function measurePath(path) {
  const segmentLengths = [];
  let total = 0;

  for (let index = 1; index < path.length; index += 1) {
    const prev = path[index - 1];
    const next = path[index];
    const length = distanceMeters(prev.lat, prev.lng, next.lat, next.lng);
    segmentLengths.push(length);
    total += length;
  }

  return { segmentLengths, total };
}

function pointAtProgress(path, lengths, progress) {
  if (path.length === 1 || lengths.total === 0) {
    return path[path.length - 1];
  }

  let remaining = lengths.total * progress;

  for (let index = 1; index < path.length; index += 1) {
    const segmentLength = lengths.segmentLengths[index - 1];
    if (remaining <= segmentLength) {
      const prev = path[index - 1];
      const next = path[index];
      const localProgress = segmentLength === 0 ? 1 : remaining / segmentLength;
      return {
        lat: prev.lat + (next.lat - prev.lat) * localProgress,
        lng: prev.lng + (next.lng - prev.lng) * localProgress,
      };
    }
    remaining -= segmentLength;
  }

  return path[path.length - 1];
}

function createVehicleIcon(vehicle, isSelected) {
  const typeClass = vehicle.routeType === "tram" ? "vehicle-marker--tram" : "vehicle-marker--bus";
  const moveClass = Number(vehicle.speed) > 0 ? "vehicle-marker--moving" : "vehicle-marker--stopped";
  const selectedClass = isSelected ? "vehicle-marker--selected" : "";

  return L.divIcon({
    className: "",
    html: `<div class="vehicle-marker ${typeClass} ${moveClass} ${selectedClass}">${escapeHtml(vehicle.routeLabel)}</div>`,
    iconSize: [40, 34],
    iconAnchor: [20, 17],
    popupAnchor: [0, -18],
  });
}

function renderStopMarkers() {
  state.stopLayer.clearLayers();
  state.stopMarkers.clear();

  state.stopsById.forEach((stop) => {
    if (HIDDEN_GENERAL_STOP_IDS.has(Number(stop.id))) {
      return;
    }

    const marker = L.marker([stop.lat, stop.lng], {
      icon: createStopIcon(),
      keyboard: false,
      zIndexOffset: 40,
    });

    marker.bindPopup(renderStopPopup(stop), { className: "stop-popup" });
    marker.on("click", () => focusStop(stop));
    marker.addTo(state.stopLayer);
    state.stopMarkers.set(Number(stop.id), marker);
  });
}

function renderStopPopup(stop) {
  return `
    <div class="stop-popup">
      <h4>${escapeHtml(stop.name)}</h4>
      <p>${escapeHtml(stop.description || "")}</p>
    </div>
  `;
}

function createStopIcon() {
  return L.divIcon({
    className: "",
    html: '<div class="stop-marker"><span class="stop-marker__pin"></span></div>',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    popupAnchor: [0, -12],
  });
}

function createSelectedStopIcon(station) {
  return L.divIcon({
    className: "",
    html: `
      <div class="selected-stop-marker">
        <span class="selected-stop-marker__pin"></span>
        <span class="selected-stop-marker__label">${escapeHtml(station.name)}</span>
      </div>
    `,
    iconSize: [190, 38],
    iconAnchor: [19, 30],
    popupAnchor: [0, -30],
  });
}

function renderVehiclePopup(vehicle) {
  const mode = vehicle.routeType === "tram" ? "Трамвай" : "Автобус";
  const speed = Number(vehicle.speed) > 0 ? `${vehicle.speed} км/ч` : "стоит";
  const age = vehicle.navDate ? ` · ${formatAge(vehicle.navDate)}` : "";

  return `
    <div class="vehicle-popup">
      <h4>${mode} ${escapeHtml(vehicle.routeLabel)}</h4>
      <p>${escapeHtml(vehicle.gosNum || "без номера")} · ${speed}${age}</p>
    </div>
  `;
}

async function focusPreset(key) {
  const preset = STOP_PRESETS[key];
  if (!preset) return;

  state.selectedPresetKey = key;
  document.querySelectorAll(".stop-chip").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.preset === key);
  });

  state.map.flyTo(preset.center, preset.zoom, { duration: 0.7 });
  scheduleMapResize();
  await loadStopPanel({
    key,
    label: preset.label,
    subtitle: preset.subtitle,
    stationIds: preset.stationIds,
    center: preset.center,
  });
}

async function focusStop(stop) {
  state.selectedPresetKey = null;
  document.querySelectorAll(".stop-chip").forEach((button) => button.classList.remove("is-active"));
  state.map.flyTo([stop.lat, stop.lng], 17, { duration: 0.7 });
  scheduleMapResize();
  await loadStopPanel({
    key: `stop-${stop.id}`,
    label: stop.name,
    subtitle: stop.description,
    stationIds: [Number(stop.id)],
    center: [stop.lat, stop.lng],
  });
}

async function loadStopPanel(stopTarget) {
  state.selectedStop = stopTarget;
  state.selectedStopLayer.clearLayers();
  els.selectedStopName.textContent = stopTarget.label;
  els.selectedStopDescription.textContent = stopTarget.subtitle || "Открыты ближайшие прибытия и маршруты этой остановки.";
  els.forecastList.innerHTML = `<div class="empty-state">Загружаем прибытия...</div>`;
  els.routesList.innerHTML = `<div class="empty-state">Загружаем маршруты...</div>`;
  els.nearbyList.innerHTML = "";
  els.forecastCount.textContent = "0";
  els.routesCount.textContent = "0";

  const stationDetails = stopTarget.stationIds
    .map((id) => state.stopsById.get(Number(id)))
    .filter(Boolean);
  state.stationDirections = stationDetails;
  renderStationDirections(stationDetails);
  highlightStations(stationDetails);

  try {
    const forecastResults = await Promise.all(
      stopTarget.stationIds.map(async (stationId) => {
        const station = state.stopsById.get(Number(stationId));
        const forecasts = await callSmartTransport("getStationForecasts.php", { sid: Number(stationId) });
        return forecasts.map((forecast) => ({ ...forecast, station }));
      }),
    );
    state.forecasts = forecastResults.flat().sort((a, b) => a.arrivalTimeInSec - b.arrivalTimeInSec);
    renderForecastList();
  } catch (error) {
    console.error(error);
    state.forecasts = [];
    els.forecastList.innerHTML = `<div class="error-state">Не удалось загрузить прогноз прибытия.</div>`;
  }

  try {
    const routeResults = await Promise.all(
      stopTarget.stationIds.map(async (stationId) => {
        const station = state.stopsById.get(Number(stationId));
        const routes = await callSmartTransport("getStationRoutes.php", { sid: Number(stationId) });
        return routes.map((route) => ({ ...route, station }));
      }),
    );
    state.stationRoutes = uniqueRoutes(routeResults.flat());
    renderRouteList();
  } catch (error) {
    console.error(error);
    state.stationRoutes = [];
    els.routesList.innerHTML = `<div class="error-state">Не удалось загрузить маршруты остановки.</div>`;
  }

  renderNearbyVehicles();
}

function renderStationDirections(stations) {
  if (!stations.length) {
    els.stationDirections.innerHTML = "";
    return;
  }

  els.stationDirections.innerHTML = stations
    .map((station) => {
      return `
        <button class="direction-button" type="button" data-station-id="${station.id}">
          <strong>${escapeHtml(station.name)}</strong>
          <span>${escapeHtml(station.description || "остановка")}</span>
        </button>
      `;
    })
    .join("");

  els.stationDirections.querySelectorAll(".direction-button").forEach((button) => {
    button.addEventListener("click", () => {
      const station = state.stopsById.get(Number(button.dataset.stationId));
      if (!station) return;
      state.map.flyTo([station.lat, station.lng], 18, { duration: 0.6 });
      els.stationDirections.querySelectorAll(".direction-button").forEach((item) => item.classList.remove("is-active"));
      button.classList.add("is-active");
    });
  });
}

function highlightStations(stations) {
  stations.forEach((station) => {
    const marker = L.marker([station.lat, station.lng], {
      icon: createSelectedStopIcon(station),
      keyboard: false,
      zIndexOffset: 700,
    });

    marker.bindPopup(renderStopPopup(station), { className: "stop-popup" });
    marker.on("click", () => focusStop(station));
    marker.addTo(state.selectedStopLayer);
  });
}

function renderForecastList() {
  els.forecastCount.textContent = String(state.forecasts.length);

  if (!state.selectedStop) {
    els.forecastList.innerHTML = `<div class="empty-state">Прогноз появится после выбора остановки.</div>`;
    return;
  }

  if (!state.forecasts.length) {
    els.forecastList.innerHTML = `<div class="empty-state">Онлайн-прогноза сейчас нет. Маршруты доступны ниже.</div>`;
    return;
  }

  els.forecastList.innerHTML = state.forecasts
    .slice(0, 14)
    .map((forecast, index) => {
      const vehicle = findVehicleForForecast(forecast);
      const type = routeTypeFromId(forecast.routeTypeId);
      const badgeClass = type === "tram" ? "route-badge--tram" : "";
      const selectedClass = vehicle?.id === state.selectedVehicleId ? "is-selected" : "";

      return `
        <button class="arrival-button ${selectedClass}" type="button" data-vehicle-id="${vehicle?.id || ""}" data-route-id="${forecast.routeId}" data-index="${index}">
          <div class="arrival-main">
            <span class="route-badge ${badgeClass}">${escapeHtml(forecast.routeNumber)}</span>
            <span class="arrival-eta">${formatEta(forecast.arrivalTimeInSec)}</span>
          </div>
          <div class="arrival-meta">
            <span><strong>${escapeHtml(forecast.whereGo || forecast.lastStation || "маршрут")}</strong></span>
            <span>${escapeHtml(forecast.station?.description || forecast.station?.name || "")}</span>
            <span>${vehicle ? vehicleStatus(vehicle) : "машина еще не найдена на карте"}</span>
          </div>
        </button>
      `;
    })
    .join("");

  els.forecastList.querySelectorAll(".arrival-button").forEach((button) => {
    button.addEventListener("click", () => {
      const vehicleId = button.dataset.vehicleId;
      if (vehicleId) {
        selectVehicle(vehicleId);
        return;
      }

      const forecast = state.forecasts[Number(button.dataset.index)];
      const vehicle = findNearestRouteVehicle(forecast.routeId, state.selectedStop.center);
      if (vehicle) {
        selectVehicle(vehicle.id);
      }
    });
  });
}

function renderRouteList() {
  els.routesCount.textContent = String(state.stationRoutes.length);

  if (!state.selectedStop) {
    els.routesList.innerHTML = `<div class="empty-state">Нет выбранной остановки.</div>`;
    return;
  }

  if (!state.stationRoutes.length) {
    els.routesList.innerHTML = `<div class="empty-state">Маршруты для остановки не найдены.</div>`;
    return;
  }

  els.routesList.innerHTML = state.stationRoutes
    .map((route) => {
      const type = routeTypeFromId(route.routeTypeId);
      const badgeClass = type === "tram" ? "route-badge--tram" : "";
      const vehicle = findNearestRouteVehicle(route.id, state.selectedStop.center);

      return `
        <button class="route-button" type="button" data-route-id="${route.id}" data-vehicle-id="${vehicle?.id || ""}">
          <div class="route-main">
            <span class="route-badge ${badgeClass}">${escapeHtml(route.number)}</span>
            <strong>${escapeHtml(route.shortName || route.name)}</strong>
          </div>
          <div class="route-meta">
            <span>${escapeHtml(route.station?.description || route.station?.name || "")}</span>
            <span>${vehicle ? `Ближайшая машина: ${vehicleStatus(vehicle)}` : "сейчас без машины рядом на карте"}</span>
          </div>
        </button>
      `;
    })
    .join("");

  els.routesList.querySelectorAll(".route-button").forEach((button) => {
    button.addEventListener("click", () => {
      const vehicleId = button.dataset.vehicleId;
      if (vehicleId) {
        selectVehicle(vehicleId);
        return;
      }

      const vehicle = findNearestRouteVehicle(Number(button.dataset.routeId), state.selectedStop.center);
      if (vehicle) {
        selectVehicle(vehicle.id);
      }
    });
  });
}

function renderNearbyVehicles() {
  const vehicles = Array.from(state.vehiclesById.values());
  const origin = state.selectedStop?.center || CITY_CENTER;
  const selectedRouteIds = new Set(state.stationRoutes.map((route) => Number(route.id)));

  const nearby = vehicles
    .map((vehicle) => ({
      ...vehicle,
      distance: distanceMeters(origin[0], origin[1], vehicle.lat, vehicle.lng),
      routeMatch: selectedRouteIds.has(Number(vehicle.routeId)),
    }))
    .sort((a, b) => Number(b.routeMatch) - Number(a.routeMatch) || a.distance - b.distance)
    .slice(0, 10);

  els.vehiclesCount.textContent = String(vehicles.length);

  if (!nearby.length) {
    els.nearbyList.innerHTML = `<div class="empty-state">Транспорт пока не загружен.</div>`;
    return;
  }

  els.nearbyList.innerHTML = nearby
    .map((vehicle) => {
      const badgeClass = vehicle.routeType === "tram" ? "route-badge--tram" : "";
      const selectedClass = vehicle.id === state.selectedVehicleId ? "is-selected" : "";

      return `
        <button class="vehicle-button ${selectedClass}" type="button" data-vehicle-id="${vehicle.id}">
          <div class="vehicle-main">
            <span class="route-badge ${badgeClass}">${escapeHtml(vehicle.routeLabel)}</span>
            <strong>${vehicle.routeType === "tram" ? "Трамвай" : "Автобус"}</strong>
          </div>
          <div class="vehicle-meta">
            <span>${vehicleStatus(vehicle)}</span>
            <span>${Math.round(vehicle.distance)} м от выбранной точки</span>
          </div>
        </button>
      `;
    })
    .join("");

  els.nearbyList.querySelectorAll(".vehicle-button").forEach((button) => {
    button.addEventListener("click", () => selectVehicle(button.dataset.vehicleId));
  });
}

function selectVehicle(vehicleId) {
  const vehicle = state.vehiclesById.get(String(vehicleId));
  if (!vehicle) return;

  state.selectedVehicleId = vehicle.id;
  refreshVehicleMarkerIcons();
  renderNearbyVehicles();
  renderForecastList();

  const marker = state.vehicleMarkers.get(vehicle.id);
  state.map.flyTo([vehicle.lat, vehicle.lng], Math.max(state.map.getZoom(), 16), { duration: 0.6 });
  if (marker) {
    marker.openPopup();
  }
}

function findVehicleForForecast(forecast) {
  if (forecast.deviceCode) {
    const exact = state.vehiclesById.get(String(forecast.deviceCode));
    if (exact) return exact;
  }

  return findNearestRouteVehicle(forecast.routeId, [
    forecast.station?.lat || state.selectedStop?.center?.[0] || CITY_CENTER[0],
    forecast.station?.lng || state.selectedStop?.center?.[1] || CITY_CENTER[1],
  ]);
}

function findNearestRouteVehicle(routeId, origin) {
  const candidates = Array.from(state.vehiclesById.values()).filter((vehicle) => Number(vehicle.routeId) === Number(routeId));
  if (!candidates.length) return null;

  return candidates
    .map((vehicle) => ({
      vehicle,
      distance: distanceMeters(origin[0], origin[1], vehicle.lat, vehicle.lng),
    }))
    .sort((a, b) => a.distance - b.distance)[0].vehicle;
}

function uniqueRoutes(routes) {
  const map = new Map();
  routes.forEach((route) => {
    const key = Number(route.id);
    if (!map.has(key)) {
      map.set(key, route);
    }
  });

  return Array.from(map.values()).sort((a, b) => {
    const aType = Number(a.routeTypeId);
    const bType = Number(b.routeTypeId);
    if (aType !== bType) return aType - bType;
    return String(a.number).localeCompare(String(b.number), "ru", { numeric: true });
  });
}

function routeTypeFromId(routeTypeId) {
  return Number(routeTypeId) === 4 ? "tram" : "bus";
}

function vehicleStatus(vehicle) {
  const speed = Number(vehicle.speed) > 0 ? `${vehicle.speed} км/ч` : "стоит";
  const number = vehicle.gosNum ? ` · ${vehicle.gosNum}` : "";
  const age = vehicle.navDate ? ` · ${formatAge(vehicle.navDate)}` : "";
  return `${speed}${number}${age}`;
}

function formatEta(seconds) {
  const minutes = Math.max(0, Math.round(Number(seconds || 0) / 60));
  if (minutes <= 0) return "сейчас";
  return `${minutes} мин`;
}

function formatAge(date) {
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return "только что";
  return `${Math.round(seconds / 60)} мин назад`;
}

function parseSmartDate(value) {
  if (!value) return null;
  const hasTimezone = /(?:z|[+-]\d{2}:?\d{2})$/i.test(value);
  const parsed = new Date(hasTimezone ? value : `${value}Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatTime(date) {
  return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function setStatus(text) {
  els.statusText.textContent = text;
}

function scheduleMapResize() {
  window.requestAnimationFrame(() => state.map.invalidateSize());
  window.setTimeout(() => state.map.invalidateSize(), 250);
  window.setTimeout(() => state.map.invalidateSize(), 1000);
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const radius = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toRad(value) {
  return (value * Math.PI) / 180;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

document.addEventListener("DOMContentLoaded", init);
