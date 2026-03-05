// Updated default coordinates to center the entire Philippines
    const phDefaultCenter = [12.8797, 121.7740]; 
    const phDefaultZoom = 6; 

    const layers = {
        satellite: L.tileLayer('http://{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',{subdomains:['mt0','mt1','mt2','mt3']}),
        topo: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png'),
        hybrid: L.tileLayer('http://{s}.google.com/vt/lyrs=s,h&x={x}&y={y}&z={z}',{subdomains:['mt0','mt1','mt2','mt3']}),
        terrain: L.tileLayer('http://{s}.google.com/vt/lyrs=p&x={x}&y={y}&z={z}',{subdomains:['mt0','mt1','mt2','mt3']})
    };

    const map = L.map('map', { center: phDefaultCenter, zoom: phDefaultZoom, layers: [layers.satellite] });
    let centerMarker, activeLayer, lastGeo;

    // Set initial map state
    updateLocation(phDefaultCenter[0], phDefaultCenter[1]);

    function resetMapView() {
        map.setView(phDefaultCenter, phDefaultZoom);
    }

    function updateMapType() {
        const type = document.getElementById('mapType').value;
        Object.values(layers).forEach(l => map.removeLayer(l));
        layers[type].addTo(map);
    }

    map.on('click', (e) => {
        updateLocation(e.latlng.lat, e.latlng.lng);
        if (activeLayer) map.removeLayer(activeLayer);
        document.getElementById('exportGroup').style.display = 'none';
        document.getElementById('status').innerText = "Pin moved. Ready for new analysis.";
        document.getElementById('progress-bar-container').style.display = 'none';
    });

    async function detectLocation() {
        if (!navigator.geolocation) return alert("GPS not supported.");
        navigator.geolocation.getCurrentPosition(async (pos) => {
            const { latitude, longitude } = pos.coords;
            map.setView([latitude, longitude], 14);
            updateLocation(latitude, longitude);
        });
    }

    async function updateLocation(lat, lng) {
        document.getElementById('lat').value = lat.toFixed(4);
        document.getElementById('lng').value = lng.toFixed(4);
        if (centerMarker) map.removeLayer(centerMarker);
        centerMarker = L.marker([lat, lng], {draggable: true}).addTo(map);
        
        document.getElementById('gndVal').innerText = "...";
        try {
            const res = await fetchElev([{latitude: lat, longitude: lng}]);
            document.getElementById('gndVal').innerText = Math.round(res[0].elevation);
        } catch (e) {
            document.getElementById('gndVal').innerText = "Error";
        }
    }

    async function fetchElev(pts) {
        const res = await fetch('https://api.open-elevation.com/api/v1/lookup', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ locations: pts })
        });
        const data = await res.json();
        return data.results;
    }

    async function runAnalysis() {
        const btn = document.getElementById('genBtn');
        const status = document.getElementById('status');
        const pBar = document.getElementById('progress-bar');
        const pCont = document.getElementById('progress-bar-container');
        const exportGroup = document.getElementById('exportGroup');
        
        const mode = document.getElementById('mode').value;
        const radius = parseInt(document.getElementById('radius').value);
        const spacing = parseFloat(document.getElementById('resDetail').value);
        const lat = parseFloat(document.getElementById('lat').value);
        const lng = parseFloat(document.getElementById('lng').value);
        const obsH = parseFloat(document.getElementById('obsHeight').value);
        const groundH = parseFloat(document.getElementById('gndVal').innerText);

        if (isNaN(groundH)) {
            status.innerText = "Please wait for ground elevation to load.";
            return;
        }

        btn.disabled = true;
        pBar.style.width = '0%'; 
        pCont.style.display = 'block';
        exportGroup.style.display = 'none';
        status.innerText = "Building Grid...";

        try {
            const buffer = turf.buffer(turf.point([lng, lat]), radius, {units: 'kilometers'});
            const grid = turf.pointGrid(turf.bbox(buffer), spacing, {units: 'kilometers', mask: buffer});
            const pts = grid.features.map(f => ({ latitude: f.geometry.coordinates[1], longitude: f.geometry.coordinates[0] }));
            
            let res = [];
            for (let i = 0; i < pts.length; i += 150) {
                const chunk = await fetchElev(pts.slice(i, i + 150));
                res = res.concat(chunk);
                
                const percent = Math.round(((i + chunk.length) / pts.length) * 100);
                pBar.style.width = percent + '%';
                status.innerText = `Fetching Elevations: ${Math.min(percent, 100)}%`;
            }

            status.innerText = "Calculating Line of Sight...";
            const totalObs = groundH + obsH;
            const vis = res.filter(t => {
                const d = turf.distance([lng, lat], [t.longitude, t.latitude]);
                const drop = (d * d) / 12.742; 
                return t.elevation > (totalObs - drop - 2);
            }).map(r => turf.point([r.longitude, r.latitude]));

            status.innerText = "Drawing Geometry...";
            let hull = turf.concave(turf.featureCollection(vis), { maxEdge: spacing * 2.5, units: 'kilometers' });

            if (mode === 'inverted' && hull) {
                hull = turf.difference(buffer, hull);
            }

            if (activeLayer) map.removeLayer(activeLayer);
            if (hull) {
                activeLayer = L.geoJSON(hull, { 
                    style: { color: mode === 'visible' ? '#1a73e8' : '#d93025', fillOpacity: 0.5, weight: 2 } 
                }).addTo(map);
                
                lastGeo = hull;
                exportGroup.style.display = 'flex';
                status.innerText = "✅ Analysis Complete.";
            } else {
                status.innerText = "⚠️ No geometry generated. Try standard mode.";
            }

        } catch (e) { 
            status.innerText = "❌ Error encountered. Try a smaller radius."; 
        } finally { 
            btn.disabled = false; 
        }
    }

    function downloadFile(content, filename, type) {
        const blob = new Blob([content], {type: type});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
    }

    function downloadGeoJSON() {
        if (!lastGeo) return;
        downloadFile(JSON.stringify(lastGeo), `PH_Terrain_Export.geojson`, "application/json");
    }

    function downloadKML() {
        if (!lastGeo) return;
        
        const geomType = lastGeo.geometry.type;
        const coords = lastGeo.geometry.coordinates;
        const color = document.getElementById('mode').value === 'visible' ? '80e8731a' : '802530d9'; 
        const lineColor = document.getElementById('mode').value === 'visible' ? 'ffe8731a' : 'ff2530d9';

        function makeLinearRing(ring) {
            return `<LinearRing><coordinates>${ring.map(c => `${c[0]},${c[1]},0`).join(' ')}</coordinates></LinearRing>`;
        }

        let geomXml = "";
        if (geomType === "Polygon") {
            geomXml = `<Polygon>
                <outerBoundaryIs>${makeLinearRing(coords[0])}</outerBoundaryIs>
                ${coords.slice(1).map(ring => `<innerBoundaryIs>${makeLinearRing(ring)}</innerBoundaryIs>`).join('')}
            </Polygon>`;
        } else if (geomType === "MultiPolygon") {
            geomXml = `<MultiGeometry>
                ${coords.map(poly => `<Polygon>
                    <outerBoundaryIs>${makeLinearRing(poly[0])}</outerBoundaryIs>
                    ${poly.slice(1).map(ring => `<innerBoundaryIs>${makeLinearRing(ring)}</innerBoundaryIs>`).join('')}
                </Polygon>`).join('')}
            </MultiGeometry>`;
        }

        const kmlString = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>PH Terrain Analysis</name>
    <Style id="polyStyle">
      <LineStyle><color>${lineColor}</color><width>2</width></LineStyle>
      <PolyStyle><color>${color}</color></PolyStyle>
    </Style>
    <Placemark>
      <name>${document.getElementById('mode').value === 'visible' ? 'Line of Sight' : 'Shadow Zones'}</name>
      <styleUrl>#polyStyle</styleUrl>
      ${geomXml}
    </Placemark>
  </Document>
</kml>`;
        
        downloadFile(kmlString, `PH_Terrain_3D.kml`, "application/vnd.google-earth.kml+xml");
    }