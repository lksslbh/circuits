import { Vector } from "./maths.js";
import {
    Capacitor,
    ISource,
    Node,
    NonOhmicResistor,
    Resistor,
    VSource,
} from "./solverClasses.js";

const coordinatePrecision = 1e9;
const thermalVoltage = 0.02585;
const exponentialLimit = 40;
const fixedVoltageTolerance = 1e-9;
const supportedComponentTypes = new Set([
    "Wire",
    "Resistor",
    "Diode",
    "Capacitor",
    "CurrentSource",
    "VoltageSource",
    "FixedVoltage",
    "SignalGenerator",
]);

function normaliseCoordinate(value) {
    if (!Number.isFinite(value)) {
        throw new RangeError("Connection coordinates must be finite numbers.");
    }

    const rounded = Math.round(value * coordinatePrecision) / coordinatePrecision;
    return Object.is(rounded, -0) ? 0 : rounded;
}

function connectionKey(position) {
    return [position.x, position.y, position.z ?? 0]
        .map(normaliseCoordinate)
        .join(",");
}

function requireFiniteParameter(value, name, minimum = -Infinity) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < minimum) {
        throw new RangeError(`${name} must be a finite number >= ${minimum}.`);
    }
    return number;
}

function limitedExponential(value) {
    if (value <= exponentialLimit) return Math.exp(value);

    const limitValue = Math.exp(exponentialLimit);
    return limitValue * (1 + value - exponentialLimit);
}

function limitedExponentialDerivative(value) {
    return value <= exponentialLimit
        ? Math.exp(value)
        : Math.exp(exponentialLimit);
}

function createDiodeFunctions(component) {
    const forwardThreshold = requireFiniteParameter(
        component.forwardVoltage ?? 0.7,
        "Diode forward threshold",
        0,
    );
    const reverseThreshold = requireFiniteParameter(
        component.reverseVoltage ?? 5,
        "Diode reverse threshold",
        0,
    );
    const saturationCurrent = requireFiniteParameter(
        component.saturationCurrent ?? 1e-12,
        "Diode saturation current",
        0,
    );
    const idealityFactor = requireFiniteParameter(
        component.idealityFactor ?? 1,
        "Diode ideality factor",
        Number.EPSILON,
    );
    const voltageScale = idealityFactor * thermalVoltage;

    function branch(overdrive) {
        if (overdrive <= 0 || saturationCurrent === 0) {
            return { current: 0, conductance: 0 };
        }

        const exponent = overdrive / voltageScale;
        const exponential = limitedExponential(exponent);
        const activation = exponential - 1;

        return {
            current: saturationCurrent * activation * activation,
            conductance:
                (2 *
                    saturationCurrent *
                    activation *
                    limitedExponentialDerivative(exponent)) /
                voltageScale,
        };
    }

    function requireVoltage(voltage) {
        if (!Number.isFinite(voltage)) {
            throw new RangeError("Diode voltage must be a finite number.");
        }
    }

    return {
        current(voltage) {
            requireVoltage(voltage);

            if (voltage > forwardThreshold) {
                return branch(voltage - forwardThreshold).current;
            }
            if (voltage < -reverseThreshold) {
                return -branch(-voltage - reverseThreshold).current;
            }
            return 0;
        },

        conductance(voltage) {
            requireVoltage(voltage);

            if (voltage > forwardThreshold) {
                return branch(voltage - forwardThreshold).conductance;
            }
            if (voltage < -reverseThreshold) {
                return branch(-voltage - reverseThreshold).conductance;
            }
            return 0;
        },
    };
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
                component.layer,
            ),
    );
}

class DisjointSet {
    constructor() {
        this.parents = new Map();
        this.ranks = new Map();
    }

    has(value) {
        return this.parents.has(value);
    }

    add(value) {
        if (this.has(value)) return;
        this.parents.set(value, value);
        this.ranks.set(value, 0);
    }

    find(value) {
        const parent = this.parents.get(value);
        if (parent === undefined) {
            throw new Error(`Unknown connection point: ${value}`);
        }

        if (parent !== value) {
            this.parents.set(value, this.find(parent));
        }

        return this.parents.get(value);
    }

    union(first, second) {
        let firstRoot = this.find(first);
        let secondRoot = this.find(second);
        if (firstRoot === secondRoot) return;

        const firstRank = this.ranks.get(firstRoot);
        const secondRank = this.ranks.get(secondRoot);

        if (firstRank < secondRank) {
            [firstRoot, secondRoot] = [secondRoot, firstRoot];
        }

        this.parents.set(secondRoot, firstRoot);
        if (firstRank === secondRank) {
            this.ranks.set(firstRoot, firstRank + 1);
        }
    }
}

function requireConnectionCount(component, connections, count) {
    if (connections.length !== count) {
        const connectionLabel = count === 1 ? "point" : "points";
        throw new Error(
            `${component.type} requires exactly ${count} connection ${connectionLabel}.`,
        );
    }
}

/**
 * Convert the currently supported canvas components into solver data.
 * Wires define electrical nets, and fixed-voltage components set the voltage
 * and fixed state of their connected node. Two-terminal components retain the
 * canvas connection order as solver terminals a and b.
 */
export function convert(components) {
    if (!Array.isArray(components)) {
        throw new TypeError("convert expects an array of canvas components.");
    }

    const nets = new DisjointSet();
    const connectionOrder = [];
    const componentRecords = [];
    const fixedVoltageRecords = [];

    function register(position) {
        const key = connectionKey(position);
        if (!nets.has(key)) {
            nets.add(key);
            connectionOrder.push(key);
        }
        return key;
    }

    for (const component of components) {
        if (!supportedComponentTypes.has(component.type)) throw new Error(`Unsupported component: ${component.type}`);

        const connections = getGlobalConnectionPoints(component);
        if (component.type === "FixedVoltage") {
            requireConnectionCount(component, connections, 1);
            fixedVoltageRecords.push({
                component,
                connection: register(connections[0]),
            });
            continue;
        }

        if (component.type === "SignalGenerator" && component.sourceType === "fixed voltage") {
            requireConnectionCount(component, connections, 1);
            componentRecords.push({ component, first: null, second: register(connections[0]) });
            continue;
        }
        requireConnectionCount(component, connections, 2);
        const first = register(connections[0]);
        const second = register(connections[1]);

        if (component.type === "Wire") {
            nets.union(first, second);
        } else {
            componentRecords.push({ component, first, second });
        }
    }

    // A terminal touching a wire makes a junction on that layer. Two wires
    // crossing between endpoints stay independent.
    for (const wire of components.filter(part => part.type === "Wire")) {
        const {start, end} = wire;
        if (start.z !== end.z) continue;
        const dx = end.x-start.x, dy = end.y-start.y;
        const length = Math.hypot(dx,dy);
        if (!length) continue;
        for (const key of connectionOrder) {
            const [x,y,z] = key.split(",").map(Number);
            if (z !== start.z) continue;
            const along = ((x-start.x)*dx + (y-start.y)*dy)/length;
            const across = ((x-start.x)*dy - (y-start.y)*dx)/length;
            if (along >= -1e-9 && along <= length+1e-9 && Math.abs(across) <= 1e-9) {
                nets.union(connectionKey(start),key);
            }
        }
    }
    const fixedVoltageByRoot = new Map();

    for (const { component, connection } of fixedVoltageRecords) {
        const root = nets.find(connection);
        const voltage = requireFiniteParameter(
            component.voltage,
            "Fixed voltage",
        );
        const existingVoltage = fixedVoltageByRoot.get(root);

        if (
            existingVoltage !== undefined &&
            Math.abs(existingVoltage - voltage) > fixedVoltageTolerance
        ) {
            throw new Error(
                `Conflicting fixed voltages on one net: ${existingVoltage} V and ${voltage} V.`,
            );
        }

        fixedVoltageByRoot.set(root, voltage);
    }

    const circuitNodes = [];
    const nodeIndexByRoot = new Map();

    for (const connection of connectionOrder) {
        const root = nets.find(connection);
        if (nodeIndexByRoot.has(root)) continue;

        nodeIndexByRoot.set(root, circuitNodes.length);
        const fixedVoltage = fixedVoltageByRoot.get(root);
        circuitNodes.push(
            new Node(fixedVoltage ?? 0, fixedVoltage !== undefined),
        );
    }

    const circuitComponents = componentRecords.map(
        ({ component, first, second }) => {
            const nodeA = first === null ? -1 : nodeIndexByRoot.get(nets.find(first));
            const nodeB = nodeIndexByRoot.get(nets.find(second));

            if (component.type === "SignalGenerator") {
                const Source = component.sourceType === "current" ? ISource : VSource;
                const source = new Source(nodeA, nodeB, 0);
                source.generator = component;
                return source;
            }
            if (component.type === "Resistor") {
                requireFiniteParameter(component.resistance, "Resistance", Number.MIN_VALUE);
                return new Resistor(nodeA, nodeB, component.resistance);
            }

            if (component.type === "Diode") {
                const { current, conductance } =
                    createDiodeFunctions(component);
                return new NonOhmicResistor(
                    nodeA,
                    nodeB,
                    current,
                    conductance,
                );
            }

            if (component.type === "CurrentSource") {
                return new ISource(
                    nodeA,
                    nodeB,
                    requireFiniteParameter(component.current, "Source current"),
                );
            }

            if (component.type === "VoltageSource") {
                return new VSource(
                    nodeA,
                    nodeB,
                    requireFiniteParameter(component.voltage, "Source voltage"),
                );
            }

            if (component.type === "Capacitor") {
                return new Capacitor(
                    nodeA,
                    nodeB,
                    requireFiniteParameter(
                        component.capacitance,
                        "Capacitance",
                        0,
                    ),
                );
            }

            throw new Error(`Unsupported component type: ${component.type}`);
        },
    );

    return {
        nodes: circuitNodes,
        components: circuitComponents,
        terminals: new Map(components.map(part => [
            part, getGlobalConnectionPoints(part).map(pos => nodeIndexByRoot.get(nets.find(connectionKey(pos)))),
        ])),
        parts: componentRecords.map(record => record.component),
    };
}
