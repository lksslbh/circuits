import { Vector } from "./maths.js";
import {
    Capacitor,
    CurrentSource,
    Diode,
    FixedVoltage,
    MOSFET,
    Oscilloscope,
    Resistor,
    SignalGenerator,
    UniversalInductor,
    VoltageSource,
    Wire,
} from "./canvasComponents.js";

const FORMAT_HEADER = "Circuit Sandbox export v1";

function getGlobalConnectionPoints(component) {
    if (component.type === "Wire") {
        return [component.start, component.end];
    }

    const radians = (component.rotation * Math.PI) / 180;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);

    return component.connections.map((connection) => new Vector(
        component.position.x + connection.x * cosine - connection.y * sine,
        component.position.y + connection.x * sine + connection.y * cosine,
        component.layer,
    ));
}

function formatConnectionPoints(component) {
    const lines = [];

    getGlobalConnectionPoints(component).forEach((point, index) => {
        const connectionNumber = index + 1;
        lines.push(`Connection.${connectionNumber}.X: ${point.x}`);
        lines.push(`Connection.${connectionNumber}.Y: ${point.y}`);
        lines.push(`Connection.${connectionNumber}.Z: ${point.z}`);
    });

    return lines;
}

function flattenProperties(properties, path = "") {
    const lines = [];

    for (const [name, value] of Object.entries(properties)) {
        if (name === "ReadOnly") continue;

        const propertyPath = path ? `${path}.${name}` : name;
        if (value && typeof value === "object" && !Array.isArray(value)) {
            lines.push(...flattenProperties(value, propertyPath));
        } else {
            lines.push(`${propertyPath}: ${String(value)}`);
        }
    }

    return lines;
}

/** Convert the current component list to a readable, line-oriented text file. */
export function exportCircuitText(components) {
    const lines = [
        `# ${FORMAT_HEADER}`,
        "# Each component is additive when imported; existing components are preserved.",
        "",
    ];

    components.forEach((component, index) => {
        lines.push(`[Component ${index + 1}]`);
        lines.push(`Type: ${component.type}`);
        lines.push(...flattenProperties(component.getProperties()));
        lines.push(...formatConnectionPoints(component));
        lines.push("");
    });

    return `${lines.join("\n").trimEnd()}\n`;
}

function parseValue(value) {
    const trimmed = value.trim();
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    if (trimmed !== "" && Number.isFinite(Number(trimmed))) {
        return Number(trimmed);
    }
    return trimmed;
}

function parseCircuitText(text) {
    const records = [];
    let record = null;

    text.split(/\r?\n/).forEach((line, index) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) return;

        const section = trimmed.match(/^\[Component(?:\s+\d+)?\]$/i);
        if (section) {
            if (record) records.push(record);
            record = { values: {}, line: index + 1 };
            return;
        }

        if (!record) {
            throw new Error(`Expected a component section near line ${index + 1}.`);
        }

        const separator = trimmed.indexOf(":");
        if (separator < 1) {
            throw new Error(`Expected "Property: value" near line ${index + 1}.`);
        }

        const key = trimmed.slice(0, separator).trim();
        record.values[key] = parseValue(trimmed.slice(separator + 1));
    });

    if (record) records.push(record);
    return records;
}

function value(values, key, fallback) {
    return values[key] === undefined ? fallback : values[key];
}

function createComponent(values) {
    const type = values.Type;
    const position = new Vector(
        value(values, "Position.X", 0),
        value(values, "Position.Y", 0),
    );
    const name = value(values, "Name", type);
    const rotation = value(values, "Rotation", 0);
    const layer = value(values, "Layer", 0);

    switch (type) {
        case "Resistor":
            return new Resistor(name, position, rotation, layer, value(values, "Parameters.R", 100));
        case "Capacitor":
            return new Capacitor(name, position, rotation, layer, value(values, "Parameters.C", 0.000001));
        case "UniversalInductor":
            return new UniversalInductor(name, position, rotation, layer, value(values, "Parameters.L", 0.001));
        case "Diode":
            return new Diode(name, position, rotation, layer);
        case "MOSFET":
            return new MOSFET(name, position, rotation, layer, value(values, "Parameters.MOSFET Type", "nmos"));
        case "VoltageSource":
            return new VoltageSource(name, position, rotation, layer, value(values, "Parameters.V", 5));
        case "CurrentSource":
            return new CurrentSource(name, position, rotation, layer, value(values, "Parameters.I", 1));
        case "SignalGenerator":
            return new SignalGenerator(
                name,
                position,
                rotation,
                layer,
                value(values, "Parameters.Waveform", "sine"),
                value(values, "Parameters.Source Type", "voltage"),
            );
        case "Oscilloscope":
            return new Oscilloscope(
                name,
                position,
                rotation,
                layer,
                value(values, "Parameters.Channel Count", 2),
            );
        case "FixedVoltage":
            return new FixedVoltage(name, position, rotation, layer, value(values, "Parameters.V", 0));
        case "Wire": {
            const start = new Vector(
                value(values, "Start.X", 0),
                value(values, "Start.Y", 0),
                value(values, "Start.Z", 0),
            );
            const end = new Vector(
                value(values, "End.X", 0),
                value(values, "End.Y", 0),
                value(values, "End.Z", 0),
            );
            return new Wire(start, end);
        }
        default:
            throw new Error(`Unsupported component type "${type}".`);
    }
}

/** Parse and append components. The supplied array is never cleared or replaced. */
export function importCircuitText(text, components) {
    const records = parseCircuitText(text);
    const imported = records.map(({ values, line }) => {
        if (!values.Type) throw new Error(`Component near line ${line} has no Type.`);

        const component = createComponent(values);
        for (const [property, propertyValue] of Object.entries(values)) {
            if (property !== "Type" && !property.startsWith("ReadOnly.")) {
                component.setProperty(property, propertyValue);
            }
        }
        return component;
    });

    components.push(...imported);
    return imported;
}

export function downloadCircuitText(components, filename = "circuit.txt") {
    const blob = new Blob([exportCircuitText(components)], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}
