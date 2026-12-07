import { setupScope } from "./scope.js";
import { Vector } from "./maths.js";
import {
    Capacitor,
    CurrentSource,
    Diode,
    FixedVoltage,
    MOSFET,
    Resistor,
    SignalGenerator,
    UniversalInductor,
    VoltageSource,
    Wire,
} from "./canvasComponents.js?v=20260731-diode-model";

const canvas = document.getElementById("circuit-canvas");
const ctx = canvas.getContext("2d");
const propertiesPanel = document.getElementById("properties-panel");

const offscreen = document.createElement("canvas");
offscreen.width = canvas.width;
offscreen.height = canvas.height;

const offCtx = offscreen.getContext("2d");

const layerFromInput = document.getElementById("layer-from");
const layerToInput = document.getElementById("layer-to");
const addComponentButton = document.getElementById("add-component");
const componentsMenu = document.getElementById("components-menu");

const minZoom = 0.2;
const maxZoom = 5;
const zoomStep = 1.05;
const gridSize = 10;

let zoom = 1.5;
let pan = new Vector(0, 0);
let isPanning = false;
let isLMB = false;
let lastMousePosition = new Vector(0, 0);
let mouseGridPosition = null;
let selectedComponent = null;
const selectedComponents = new Set();
let selectedTerminal = 0;
let hoveredComponent = null;
let startedPickUpOffset = new Vector(0, 0);
let dragGridPosition = null;
let canDragSelection = false;
let upperLayer = 100;
let lowerLayer = 0;

const driver = new SignalGenerator("Input", new Vector(5, 7), 0, 0, "step");
driver.delay = 0.001;
driver.final = 5;
const resistor = new Resistor("R1", new Vector(10, 7), 0, 0, 1000);
const cap = new Capacitor("C1", new Vector(15, 7), 90, 0, 1e-6);
const components = [
    driver, resistor, cap,
    new FixedVoltage("Ground", new Vector(5, 7), 90, 0),
    new FixedVoltage("Ground", new Vector(15, 12), 90, 0),
];
const scope = setupScope(components, cap);
canvas.parentElement.appendChild(document.querySelector(".component-controls"));

function opacity(layer) {
    if (layer <= upperLayer && layer >= lowerLayer) {
        return 1;
    } else if (layer < lowerLayer) {
        return (1 / (lowerLayer - layer + 1)) ** 2;
    } else if (layer > upperLayer) {
        return (1 / (layer - upperLayer + 1)) ** 2;
    }
}

function addComponent(name) {
    scope.invalidate();
    switch (name) {
        case "Wire":
            components.push(new Wire(new Vector(0, 0, 0), new Vector(3, 0, 0)));
            break;
        case "Resistor":
            components.push(
                new Resistor("Resistor", new Vector(0, 0), 0, 0, 100),
            );
            break;
        case "Capacitor":
            components.push(
                new Capacitor("Capacitor", new Vector(0, 0), 0, 0, 0.000001),
            );
            break;
        case "Universal Inductor":
            components.push(
                new UniversalInductor(
                    "Inductor",
                    new Vector(0, 0),
                    0,
                    0,
                    0.001,
                ),
            );
            break;
        case "Diode":
            components.push(new Diode("Diode", new Vector(0, 0), 0, 0));
            break;
        case "MOSFET":
            components.push(
                new MOSFET("MOSFET", new Vector(0, 0), 0, 0, "nmos"),
            );
            break;
        case "Voltage Source":
            components.push(
                new VoltageSource(
                    "Voltage Source",
                    new Vector(0, 0),
                    0,
                    0,
                    5,
                ),
            );
            break;
        case "Current Source":
            components.push(
                new CurrentSource(
                    "Current Source",
                    new Vector(0, 0),
                    0,
                    0,
                    1,
                ),
            );
            break;
        case "Signal Generator":
            components.push(
                new SignalGenerator(
                    "Signal Generator",
                    new Vector(0, 0),
                    0,
                    0,
                    "sine",
                ),
            );
            break;
        case "Fixed Voltage / Ground":
            components.push(
                new FixedVoltage("Ground", new Vector(0, 0), 0, 0, 0),
            );
            break;
    }
    draw();
}

function updateVisibleLayerRange(fromLayer, toLayer) {
    lowerLayer = fromLayer;
    upperLayer = toLayer;
    draw();
}

function resizeCanvas() {
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    offscreen.width = canvas.width;
    offscreen.height = canvas.height;
    draw();
}

function getCanvasPosition(event) {
    const rect = canvas.getBoundingClientRect();

    return new Vector(event.clientX - rect.left, event.clientY - rect.top);
}

function canvasToGridPosition(position) {
    return new Vector(
        (position.x - pan.x) / (gridSize * zoom),
        (position.y - pan.y) / (gridSize * zoom),
    );
}

function updateMouseGridPosition(event) {
    mouseGridPosition = canvasToGridPosition(getCanvasPosition(event));
}

function formatPropertyValue(value) {
    if (typeof value === "number") return String(value);
    return String(value);
}

function renderPropertyGroup(properties, parentPath = "") {
    const fragment = document.createDocumentFragment();

    for (const [name, value] of Object.entries(properties)) {
        if (name === "Visible") continue;

        const path = parentPath ? `${parentPath}.${name}` : name;

        if (value && typeof value === "object" && !Array.isArray(value)) {
            const heading = document.createElement("h3");
            heading.textContent = name;
            fragment.appendChild(heading);
            fragment.appendChild(renderPropertyGroup(value, path));
            continue;
        }

        const row = document.createElement("div");
        row.className = "property-row";

        const label = document.createElement("label");
        label.textContent = name;
        row.appendChild(label);

        let control;

        const selectChoices = {
            "Parameters.Waveform": SignalGenerator.waveforms,
            "Parameters.Source Type": SignalGenerator.sourceTypes,
            "Parameters.MOSFET Type": MOSFET.types,
        };

        if (selectChoices[path]) {
            control = document.createElement("select");

            for (const choice of selectChoices[path]) {
                const option = document.createElement("option");
                option.value = choice;
                option.textContent = choice[0].toUpperCase() + choice.slice(1);
                control.appendChild(option);
            }
        } else {
            control = document.createElement("input");
            control.readOnly = path.startsWith("ReadOnly.");
        }

        control.value = formatPropertyValue(value);
        control.addEventListener("change", () => {
            if (!selectedComponent) return;

            scope.invalidate();
            selectedComponent.setProperty(path, control.value);
            updateHoverStates();
            draw();
            renderPropertiesPanel();
        });
        row.appendChild(control);

        fragment.appendChild(row);
    }

    return fragment;
}

function renderPropertiesPanel() {
    propertiesPanel.replaceChildren();

    if (!selectedComponent) {
        const emptyMessage = document.createElement("p");
        emptyMessage.className = "empty-properties";
        emptyMessage.textContent = "Select a component to view its properties.";
        propertiesPanel.appendChild(emptyMessage);
        return;
    }

    const type = document.createElement("div");
    type.className = "component-type";
    type.textContent = selectedComponent.type;
    propertiesPanel.appendChild(type);
    propertiesPanel.appendChild(
        renderPropertyGroup(selectedComponent.getProperties()),
    );
}

function clearSelection() {
    for (const component of components) {
        component.selected = false;
        component.selectedTerminal = 0;
    }

    selectedComponent = null;
    selectedComponents.clear();
    selectedTerminal = 0;
    renderPropertiesPanel();
}

function applySelectionState() {
    for (const component of components) {
        const isSelected = selectedComponents.has(component);
        component.selected = isSelected;
        component.selectedTerminal = 0;
    }

    if (!selectedComponent) return;

    selectedComponent.selected = selectedTerminal === 0;
    selectedComponent.selectedTerminal = selectedTerminal;
}

function selectComponent(component, terminal = 0, additive = false) {
    const isPlainGroupMemberClick =
        terminal === 0 &&
        !additive &&
        selectedComponents.size > 1 &&
        selectedComponents.has(component);

    if (isPlainGroupMemberClick) {
        selectedComponent = component;
        selectedTerminal = 0;
    } else if (terminal > 0 || !additive) {
        selectedComponents.clear();
        selectedComponent = component;
        selectedTerminal = terminal;
        selectedComponents.add(component);
    } else if (selectedComponents.has(component)) {
        selectedComponents.delete(component);

        if (selectedComponent === component) {
            selectedComponent = [...selectedComponents].pop() || null;
            selectedTerminal = 0;
        }
    } else {
        selectedComponents.add(component);
        selectedComponent = component;
        selectedTerminal = 0;
    }

    applySelectionState();
    renderPropertiesPanel();
}

function selectAllComponents() {
    selectedComponents.clear();
    for (const component of components) selectedComponents.add(component);

    selectedComponent = components[components.length - 1] || null;
    selectedTerminal = 0;
    applySelectionState();
    renderPropertiesPanel();
}

function deleteSelectedComponent() {
    if (selectedComponents.size === 0) return;

    scope.invalidate();
    for (let index = components.length - 1; index >= 0; index--) {
        if (selectedComponents.has(components[index])) {
            components.splice(index, 1);
        }
    }

    clearSelection();
    updateHoverStates();
    draw();
}

function updateHoverStates() {
    hoveredComponent = null;

    for (const component of components) {
        component.onMouseMove(mouseGridPosition, lowerLayer, upperLayer);

        const isHovered = component.hovered || component.hoveredTerminal > 0;

        if (isHovered && !hoveredComponent) {
            hoveredComponent = component;
            continue;
        }

        component.hovered = false;
        component.hoveredTerminal = 0;
    }

    applySelectionState();
}

function moveSelectedComponent() {
    scope.invalidate();
    if (!selectedComponent || !mouseGridPosition) return;

    if (selectedComponents.size > 1 && selectedTerminal === 0) {
        const currentGridPosition = mouseGridPosition.round();
        const previousGridPosition = dragGridPosition || currentGridPosition;
        const delta = currentGridPosition.subtract(previousGridPosition);
        dragGridPosition = currentGridPosition;
        moveSelectedComponents(delta);
        return;
    }

    if (selectedComponent.type === "Wire") {
        if (selectedTerminal === 1) {
            if (
                !selectedComponent.isTerminalSelectable(
                    1,
                    lowerLayer,
                    upperLayer,
                )
            ) {
                return;
            }
            selectedComponent.position = mouseGridPosition.round();
            selectedComponent.start = mouseGridPosition
                .vecPush(selectedComponent.start.z)
                .round();
            selectedComponent.connections[1] = selectedComponent.end.subtract(
                selectedComponent.start,
            ).Vec2;
        } else if (selectedTerminal === 2) {
            if (
                !selectedComponent.isTerminalSelectable(
                    2,
                    lowerLayer,
                    upperLayer,
                )
            ) {
                return;
            }
            selectedComponent.end = mouseGridPosition
                .vecPush(selectedComponent.end.z)
                .round();
            selectedComponent.connections[1] = selectedComponent.end.subtract(
                selectedComponent.start,
            ).Vec2;
        } else {
            if (
                !selectedComponent.isTerminalSelectable(
                    1,
                    lowerLayer,
                    upperLayer,
                ) ||
                !selectedComponent.isTerminalSelectable(
                    2,
                    lowerLayer,
                    upperLayer,
                )
            ) {
                return;
            }
            selectedComponent.position = mouseGridPosition
                .add(startedPickUpOffset)
                .round();
            selectedComponent.start = selectedComponent.position.vecPush(
                selectedComponent.start.z,
            );
            selectedComponent.end = selectedComponent.start.Vec2.vecPush(0).add(
                selectedComponent.connections[1].vecPush(
                    selectedComponent.end.z,
                ),
            );
        }
    } else {
        selectedComponent.position = mouseGridPosition
            .add(startedPickUpOffset)
            .round();
    }

    applySelectionState();
}

function isComponentInVisibleLayer(component) {
    if (component.type !== "Wire") {
        return component.layer >= lowerLayer && component.layer <= upperLayer;
    }

    return (
        component.isTerminalSelectable(1, lowerLayer, upperLayer) &&
        component.isTerminalSelectable(2, lowerLayer, upperLayer)
    );
}

function moveSelectedComponents(delta) {
    if (delta.x === 0 && delta.y === 0) return;

    for (const component of selectedComponents) {
        if (!isComponentInVisibleLayer(component)) return;
    }

    for (const component of selectedComponents) {
        if (component.type === "Wire") {
            const startZ = component.start.z;
            const endZ = component.end.z;
            component.start = component.start.Vec2.add(delta).vecPush(startZ);
            component.end = component.end.Vec2.add(delta).vecPush(endZ);
            component.updateConnections();
        } else {
            component.position = component.position.add(delta);
        }
    }
}

function getGlobalConnectionPoints(component) {
    if (component.type === "Wire") {
        return [component.start, component.end];
    }

    const radians = (component.rotation * Math.PI) / 180;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);

    return component.connections.map(
        (connection) =>
            new Vector(
                component.position.x +
                    connection.x * cosine -
                    connection.y * sine,
                component.position.y +
                    connection.x * sine +
                    connection.y * cosine,
            ),
    );
}

function getSelectionRotationPivot() {
    const points = [];

    for (const component of selectedComponents) {
        points.push(component.position);
        points.push(...getGlobalConnectionPoints(component));
    }

    if (points.length === 0) return null;

    const xValues = points.map((point) => point.x);
    const yValues = points.map((point) => point.y);

    return new Vector(
        (Math.min(...xValues) + Math.max(...xValues)) / 2,
        (Math.min(...yValues) + Math.max(...yValues)) / 2,
    );
}

function rotatePointAround(point, pivot) {
    const relativeX = point.x - pivot.x;
    const relativeY = point.y - pivot.y;

    // A clockwise quarter-turn in canvas/grid coordinates.
    return new Vector(pivot.x - relativeY, pivot.y + relativeX).round();
}

function rotateSelectedComponents() {
    scope.invalidate();
    const pivot = getSelectionRotationPivot();
    if (!pivot) return;

    for (const component of selectedComponents) {
        if (component.type === "Wire") {
            const startZ = component.start.z;
            const endZ = component.end.z;
            component.start = rotatePointAround(component.start, pivot).vecPush(
                startZ,
            );
            component.end = rotatePointAround(component.end, pivot).vecPush(
                endZ,
            );
            component.updateConnections();
            continue;
        }

        component.position = rotatePointAround(component.position, pivot);
        component.rotation = (component.rotation + 90) % 360;
    }
}

function drawGrid() {
    const scaledGridSize = gridSize * zoom;
    const startX = ((pan.x % scaledGridSize) + scaledGridSize) % scaledGridSize;
    const startY = ((pan.y % scaledGridSize) + scaledGridSize) % scaledGridSize;

    ctx.fillStyle = "#050505";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.beginPath();
    ctx.strokeStyle = "#181818";
    ctx.lineWidth = 1;

    for (let x = startX; x <= canvas.width; x += scaledGridSize) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
    }

    for (let y = startY; y <= canvas.height; y += scaledGridSize) {
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
    }

    ctx.stroke();
}

function drawMouseGridPosition() {
    if (!mouseGridPosition) return;

    ctx.fillStyle = "#777";
    ctx.font = '11px "SFMono-Regular", "Cascadia Code", Menlo, Consolas, monospace';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(
        `Grid: ${mouseGridPosition.x.toFixed(2)}, ${mouseGridPosition.y.toFixed(2)}`,
        10,
        10,
    );
}

function toLayers() {
    const layers = new Map();

    function getLayer(layer) {
        if (!layers.has(layer)) {
            layers.set(layer, { components: [], wireTerminals: [] });
        }

        return layers.get(layer);
    }

    for (const component of components) {
        getLayer(component.layer).components.push(component);

        if (component instanceof Wire) {
            getLayer(component.start.z).wireTerminals.push({
                component,
                terminal: 1,
            });
            getLayer(component.end.z).wireTerminals.push({
                component,
                terminal: 2,
            });
        }
    }

    return layers;
}

function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawGrid();

    const drawLast = [];
    const terminalsToDrawLast = [];

    const layers = [...toLayers().entries()].sort(
        ([layerA], [layerB]) => layerA - layerB,
    );

    for (const [layerNumber, layerContents] of layers) {
        offCtx.clearRect(0, 0, offscreen.width, offscreen.height);

        for (const component of layerContents.components) {
            if (
                component.hovered ||
                component.selected ||
                component.selectedTerminal > 0
            ) {
                drawLast.push(component);
            } else {
                component.draw(offCtx, zoom, pan);
            }
        }

        for (const { component, terminal } of layerContents.wireTerminals) {
            if (
                component.selected ||
                component.selectedTerminal === terminal ||
                component.hovered ||
                component.hoveredTerminal === terminal
            ) {
                terminalsToDrawLast.push({
                    component,
                    terminal,
                    layer: layerNumber,
                });
            } else {
                component.drawTerminal(offCtx, terminal, zoom, pan);
            }
        }

        ctx.save();
        ctx.globalAlpha = opacity(layerNumber);
        ctx.drawImage(offscreen, 0, 0);
        ctx.restore();
    }

    for (const component of drawLast) {
        component.draw(ctx, zoom, pan);
    }

    for (const { component, terminal, layer } of terminalsToDrawLast) {
        ctx.save();
        ctx.globalAlpha = opacity(layer);
        component.drawTerminal(ctx, terminal, zoom, pan);
        ctx.restore();
    }

    ctx.save();
    ctx.font = "11px monospace";
    ctx.fillStyle = "#b9c9c7";
    for (const part of components) {
        if (!part.visible || !isComponentInVisibleLayer(part) || ["Wire","FixedVoltage"].includes(part.type)) continue;
        const [a,b] = getGlobalConnectionPoints(part);
        if (!b) continue;
        const x = (a.x+b.x)*gridSize*zoom/2+pan.x;
        const y = (a.y+b.y)*gridSize*zoom/2+pan.y;
        const vertical = Math.abs(b.y-a.y)>Math.abs(b.x-a.x);
        ctx.textAlign = vertical ? "left" : "center";
        ctx.fillText(part.name,vertical ? x+15 : x,vertical ? y : y-14*zoom);
    }
    ctx.restore();
    drawMouseGridPosition();
}

function setComponentsMenuOpen(isOpen) {
    componentsMenu.hidden = !isOpen;
    addComponentButton.setAttribute("aria-expanded", String(isOpen));
}

componentsMenu.querySelectorAll("button").forEach((button) => {
    button.addEventListener("click", () => {
        addComponent(button.dataset.component);
        setComponentsMenuOpen(false);
    });
});

addComponentButton.addEventListener("click", () => {
    setComponentsMenuOpen(componentsMenu.hidden);
});

document.addEventListener("click", (event) => {
    if (
        componentsMenu.hidden ||
        componentsMenu.contains(event.target) ||
        addComponentButton.contains(event.target)
    ) {
        return;
    }

    setComponentsMenuOpen(false);
});

function handleLayerRangeChange() {
    const layerInputs = [layerFromInput, layerToInput];
    const layers = layerInputs.map((input) => Number(input.value));
    const hasInvalidLayer = layerInputs.some(
        (input, index) =>
            input.value.trim() === "" ||
            !Number.isInteger(layers[index]) ||
            layers[index] < 0,
    );

    layerInputs.forEach((input, index) => {
        const isInvalid =
            input.value.trim() === "" ||
            !Number.isInteger(layers[index]) ||
            layers[index] < 0;
        input.setAttribute("aria-invalid", String(isInvalid));
        input.setCustomValidity(
            isInvalid ? "Enter a whole number 0 or greater." : "",
        );
    });

    if (hasInvalidLayer) return;

    const hasReversedRange = layers[0] > layers[1];
    layerInputs.forEach((input) => {
        input.setAttribute("aria-invalid", String(hasReversedRange));
        input.setCustomValidity(
            hasReversedRange
                ? "The start layer must be before the end layer."
                : "",
        );
    });

    if (hasReversedRange) return;

    updateVisibleLayerRange(layers[0], layers[1]);
    clearSelection();
}

layerFromInput.addEventListener("input", handleLayerRangeChange);
layerToInput.addEventListener("input", handleLayerRangeChange);

window.addEventListener("keydown", (event) => {
    const target = event.target;
    const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target.isContentEditable;

    if (isTyping || event.repeat) return;

    if (event.key === "Escape" && !componentsMenu.hidden) {
        setComponentsMenuOpen(false);
        addComponentButton.focus();
        return;
    }

    if (event.key === "Backspace") {
        if (selectedComponents.size === 0) return;
        event.preventDefault();
        deleteSelectedComponent();
        return;
    }

    if (event.key.toLowerCase() === "a" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        selectAllComponents();
        return;
    }

    if (event.key.toLowerCase() !== "r" || selectedComponents.size === 0) return;

    rotateSelectedComponents();
    updateHoverStates();
    renderPropertiesPanel();
    draw();
});

canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
});

canvas.addEventListener("mousedown", (event) => {
    updateMouseGridPosition(event);
    updateHoverStates();

    if (event.button === 0) {
        if (scope.probing()) {
            const target = components.flatMap(component => {
                if (!component.visible) return [];
                return getGlobalConnectionPoints(component).map((point, pin) => {
                    const layer = component.type === "Wire" ? point.z : component.layer;
                    const distance = Math.hypot(point.x - mouseGridPosition.x, point.y - mouseGridPosition.y);
                    return {component, pin, layer, distance};
                });
            }).filter(p => p.layer >= lowerLayer && p.layer <= upperLayer && p.distance <= 0.8)
              .sort((a,b) => a.distance - b.distance)[0];
            scope.pick(hoveredComponent, target);
            return;
        }
        isLMB = true;

        if (hoveredComponent) {
            const terminal = hoveredComponent.hoveredTerminal;
            const isAdditiveSelection =
                terminal === 0 && (event.shiftKey || event.ctrlKey || event.metaKey);
            selectComponent(hoveredComponent, terminal, isAdditiveSelection);

            canDragSelection = selectedComponents.has(hoveredComponent);
            dragGridPosition = mouseGridPosition.round();

            if (selectedComponent) {
                startedPickUpOffset =
                    selectedComponent.position.subtract(mouseGridPosition);
            }
        } else {
            clearSelection();
            canDragSelection = false;
            dragGridPosition = null;
        }
    }

    draw();

    if (event.button !== 2) return;

    event.preventDefault();
    isPanning = true;
    lastMousePosition = getCanvasPosition(event);
});

canvas.addEventListener("mousemove", (event) => {
    updateMouseGridPosition(event);

    const mousePosition = getCanvasPosition(event);
    const delta = mousePosition.subtract(lastMousePosition);

    if (selectedComponent && isLMB && canDragSelection) {
        moveSelectedComponent();
    } else {
        updateHoverStates();
    }

    if (!isPanning) {
        draw();
        return;
    }

    pan = pan.add(delta);
    lastMousePosition = mousePosition;
    mouseGridPosition = canvasToGridPosition(mousePosition);
    updateHoverStates();
    draw();
});

canvas.addEventListener("mouseup", (event) => {
    if (event.button === 0) {
        isLMB = false;
        canDragSelection = false;
        dragGridPosition = null;
    }
    updateHoverStates();
    if (event.button === 2) isPanning = false;
    draw();
});

canvas.addEventListener("mouseleave", () => {
    isLMB = false;
    isPanning = false;
    canDragSelection = false;
    dragGridPosition = null;
    mouseGridPosition = null;
    updateHoverStates();
    draw();
});

canvas.addEventListener("wheel", (event) => {
    event.preventDefault();

    const mousePosition = getCanvasPosition(event);
    mouseGridPosition = canvasToGridPosition(mousePosition);
    const nextZoom = Math.max(
        minZoom,
        Math.min(maxZoom, zoom * (event.deltaY < 0 ? zoomStep : 1 / zoomStep)),
    );

    const scale = nextZoom / zoom;

    pan = new Vector(
        mousePosition.x - (mousePosition.x - pan.x) * scale,
        mousePosition.y - (mousePosition.y - pan.y) * scale,
    );

    zoom = nextZoom;
    mouseGridPosition = canvasToGridPosition(mousePosition);
    updateHoverStates();
    draw();
});

window.addEventListener("resize", () => {
    resizeCanvas();
});
new ResizeObserver(resizeCanvas).observe(canvas.parentElement);
renderPropertiesPanel();
resizeCanvas();
