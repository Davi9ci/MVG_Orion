(() => {
    "use strict";

    const command = {
        power: "MAIN.bEnableAll",
        halt: "MAIN.bHalt",
        reset: "MAIN.bReset",
        velocity: "MAIN.TargetVel"
    };
    const alias = path => "PLC1." + path;
    const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 3 });
    const faultSources = ["None", "Power", "Reset", "Absolute move", "Halt"];

    const readouts = {
        "MAIN.bEnableAll": {"on":"Enabled","off":"Disabled"},
        "MAIN.bAllAxesPowered": {"on":"Yes","off":"No"},
        "MAIN.bHalt": {"on":"Active","off":"Released"},
        "MAIN.bReset": {"on":"Active","off":"Clear"},
        "MAIN.TargetVel": {"format":"decimal"},
        "MAIN.bSwitchesArmed": {"on":"Armed","off":"Disarmed"},
        "MAIN.bSelectorOff": {"on":"Off","off":"Position selected"},
        "MAIN.RequestedPos": {"format":"decimal"},
        "MAIN.TargetPos": {"format":"decimal"},
        "MAIN.bMoveBusy": {"on":"Moving","off":"Idle"},
        "MAIN.bRequestHalt": {"on":"Yes","off":"No"},
        "MAIN.bHaltBusy": {"on":"Halting","off":"Idle"},
        "MAIN.Axis.1.NcToPlc.ActPos": {"format":"decimal"},
        "MAIN.Axis.1.NcToPlc.ActVelo": {"format":"decimal"},
        "MAIN.fbPower.1.Status": {"on":"Yes","off":"No"},
        "MAIN.bFLS.1": {"on":"Active","off":"Clear"},
        "MAIN.bRLS.1": {"on":"Active","off":"Clear"},
        "MAIN.AxisDiag.1.bError": {"on":"Fault","off":"Clear"},
        "MAIN.AxisDiag.1.ErrorID": {"format":"hex"},
        "MAIN.AxisDiag.1.eSource": {"format":"source"},
        "MAIN.Axis.1.NcToPlc.ErrorCode": {"format":"hex"},
        "MAIN.Axis.2.NcToPlc.ActPos": {"format":"decimal"},
        "MAIN.Axis.2.NcToPlc.ActVelo": {"format":"decimal"},
        "MAIN.fbPower.2.Status": {"on":"Yes","off":"No"},
        "MAIN.bFLS.2": {"on":"Active","off":"Clear"},
        "MAIN.bRLS.2": {"on":"Active","off":"Clear"},
        "MAIN.AxisDiag.2.bError": {"on":"Fault","off":"Clear"},
        "MAIN.AxisDiag.2.ErrorID": {"format":"hex"},
        "MAIN.AxisDiag.2.eSource": {"format":"source"},
        "MAIN.Axis.2.NcToPlc.ErrorCode": {"format":"hex"},
        "MAIN.ErrorAxis": {"format":"nonzero"},
        "MAIN.ErrorID": {"format":"hex"},
        "MAIN.errDesc": {},
        "GVL_IO.bDi1": {},
        "GVL_IO.bDi2": {},
        "MAIN.bRun": {},
        "MAIN.bAck": {},
        "MAIN.bAckMotors": {}
    };

    function format(options, value) {
        if (value === undefined || value === null || value === "") return "—";
        if (typeof value === "boolean") {
            return value ? options.on || "On" : options.off || "Off";
        }
        switch (options.format) {
            case "decimal": return decimal.format(value);
            case "hex": return value ? "0x" + Number(value).toString(16).toUpperCase() : "—";
            case "nonzero": return value || "—";
            case "source": return faultSources[value] ?? value;
            default: return value;
        }
    }

    function mount(root) {
        const hmi = window.TcHmi;
        const aliases = Object.keys(readouts).map(alias);
        const get = id => hmi.Controls.get(id);
        const plcControl = path => get("Orion_Plc_" + path.replaceAll(".", "_"));
        const buttons = {
            power: get("OrionPower"),
            halt: get("OrionHalt"),
            reset: get("OrionReset"),
            velocity: get("OrionVelocity")
        };
        const input = get("OrionVelocityInput");
        const maxVelocity = input.getMaxValue();
        const message = get("OrionMessage");
        const set = (control, text) => {
            const label = String(text);
            if (control.getText() !== label) control.setText(label);
        };
        const state = (id, name) => document.getElementById(id).dataset.state = name;
        let values = new Map();
        let lastRead = 0;
        let busy = false;
        let commandRevision = 0;
        let pollTimer;

        const value = path => values.get(alias(path));
        const fresh = () => performance.now() - lastRead < 2500 && lastRead > 0;
        const motionIdle = () => value("MAIN.bMoveBusy") === false && value("MAIN.bHaltBusy") === false;
        const stoppedAtSelector = () => motionIdle() && value("MAIN.bSelectorOff") === true &&
            value("GVL_IO.bDi1") === false && value("GVL_IO.bDi2") === false;
        // Power can be restored with a held selector while the PLC's selector latch is disarmed.
        const unpoweredAndDisarmed = () => motionIdle() && value("MAIN.bAllAxesPowered") === false &&
            value("MAIN.bSwitchesArmed") === false;
        const validVelocity = () => Number.isFinite(value(command.velocity)) &&
            value(command.velocity) > 0 && value(command.velocity) <= maxVelocity;

        function allowed(action) {
            if (!fresh() || value(command[action]) === undefined) return false;
            switch (action) {
                case "power":
                    return value(command.power) === true ||
                        ((stoppedAtSelector() || unpoweredAndDisarmed()) &&
                            validVelocity() && value("MAIN.ErrorID") === 0);
                case "halt":
                    // The PLC requires selector 00 to re-arm after a halt.
                    return value(command.halt) === false ||
                        (motionIdle() && value("MAIN.bSwitchesArmed") === false);
                case "reset":
                    return value(command.reset) === true || stoppedAtSelector();
                case "velocity":
                    return stoppedAtSelector() || unpoweredAndDisarmed() ||
                        (motionIdle() && value(command.halt) === true && value("MAIN.bSwitchesArmed") === false);
                default:
                    return false;
            }
        }

        function render() {
            for (const [path, options] of Object.entries(readouts)) {
                if (path === "MAIN.errDesc") continue;
                const current = fresh() ? value(path) : undefined;
                const label = path === "MAIN.RequestedPos" && value("MAIN.bSelectorOff") === true
                    ? "—" : format(options, current);
                set(plcControl(path), label);
            }

            const count = fresh() ? values.size : 0;
            const linkState = count === aliases.length ? "live" : count ? "partial" : "offline";
            const linkLabel = count === aliases.length ? "PLC connected" : count ? "PLC data incomplete" : "PLC unavailable";
            set(get("OrionLink"), linkLabel);
            state("OrionLink", linkState);

            const power = value(command.power);
            const halt = value(command.halt);
            const reset = value(command.reset);
            const errorId = value("MAIN.ErrorID");
            const fault = plcControl("MAIN.errDesc");
            const consoleState = get("OrionState");
            let motionState = ["Awaiting PLC data", ""];
            if (count) {
                if (errorId) motionState = ["Axis fault", "warn"];
                else if (halt) motionState = ["Manual halt active", "warn"];
                else if (value("MAIN.bHaltBusy")) motionState = ["Halting", "warn"];
                else if (value("MAIN.bMoveBusy")) motionState = ["Moving", "live"];
                else if (value("MAIN.bSwitchesArmed")) motionState = ["Selector armed", "live"];
                else if (value("MAIN.bAllAxesPowered") === false) motionState = ["Axes unpowered", ""];
                else if (value("MAIN.bAllAxesPowered") === true) motionState = ["Axes powered", "live"];
            }
            set(consoleState, motionState[0]);
            state("OrionState", motionState[1]);
            state("Orion_Plc_MAIN_errDesc", count && errorId ? "fault" : "");
            const faultLabel = !count || errorId === undefined ? "Fault status unavailable" :
                errorId ? (value("MAIN.errDesc") || "Axis fault reported") : "No active motion FB fault";
            set(fault, faultLabel);

            set(buttons.power, power ? "Disable drives" : "Enable drives");
            set(buttons.halt, halt ? "Release halt" : "Halt motion");
            set(buttons.reset, reset ? "Clear reset request" : "Reset axis faults");
            for (const action of Object.keys(command)) buttons[action].setIsEnabled(!busy && allowed(action));
            if (input.getIsEnabled() !== !busy) input.setIsEnabled(!busy);
            const hint = !count ? "You can enter a velocity. Applying it requires PLC feedback." :
                power === false && !validVelocity() && allowed("velocity") ?
                    "Enter a positive velocity and press Apply to unlock Enable drives." :
                power === false && errorId ? "Reset the axis fault before enabling the drives." :
                halt && !allowed("halt") ? "Waiting for the axes to stop and the PLC to disarm the selector." :
                halt ? "Release halt, then use selector position 00 to re-arm motion." :
                !power && allowed("power") && !stoppedAtSelector() ? "Enable the drives, then return the selector to 00 to arm motion." :
                power && value("MAIN.bSwitchesArmed") === false && value("MAIN.bSelectorOff") === false ?
                    "Return the selector to 00 to arm motion." :
                !allowed("velocity") ? "You can enter the next velocity now. Return the selector to 00 and wait to apply it." :
                !validVelocity() ? "Enter and apply a positive velocity before commanding a move." :
                "Use the physical selector to command a move.";
            set(get("OrionHint"), hint);
        }

        function notify(text, error = false) {
            set(message, text);
            state("OrionMessage", error ? "error" : "");
        }

        function read(onComplete) {
            const revision = commandRevision;
            hmi.Server.readSymbolEx(aliases, { timeout: 1800 }, result => {
                if (!root.isConnected || revision !== commandRevision) return;
                values = new Map();
                if (result.error === hmi.Errors.NONE) {
                    for (const [index, item] of (result.results ?? []).entries()) {
                        if (item.error === hmi.Errors.NONE && item.value !== undefined && item.value !== null) {
                            values.set(aliases[index], item.value);
                        }
                    }
                }
                lastRead = performance.now();
                onComplete?.();
                render();
                pollTimer = window.setTimeout(() => {
                    if (root.isConnected) read();
                }, 450);
            });
        }

        function write(path, next) {
            return new Promise((resolve, reject) => {
                hmi.Server.writeSymbolEx(alias(path), next, { timeout: 1800 }, result => {
                    const item = result.results?.[0];
                    if (result.error === hmi.Errors.NONE && item?.error === hmi.Errors.NONE) resolve();
                    else reject(new Error(item?.errorCode ?? item?.error ?? result.error));
                });
            });
        }

        async function execute(action) {
            if (busy || !allowed(action)) return;
            const path = command[action];
            const current = value(path);
            const next = action === "velocity" ? input.getValue() : !current;
            if (action === "velocity" && (!Number.isFinite(next) || next <= 0 || next > maxVelocity)) {
                notify("Enter a velocity greater than 0 and no more than " + maxVelocity + ".", true);
                return;
            }
            busy = true;
            render();
            notify("Sending command…");
            let writeAccepted = false;
            try {
                if (action === "reset" && next) {
                    try {
                        await write(path, true);
                        await new Promise(resolve => window.setTimeout(resolve, 180));
                    } finally {
                        await write(path, false);
                    }
                } else {
                    await write(path, next);
                }
                writeAccepted = true;
            } catch (error) {
                notify("Command could not be confirmed (" + error.message + "). Check PLC feedback before retrying.", true);
            } finally {
                // Discard pre-command reads and wait for fresh PLC feedback before accepting another click.
                window.clearTimeout(pollTimer);
                commandRevision += 1;
                read(() => {
                    busy = false;
                    if (!writeAccepted) return;
                    const expected = action === "reset" ? false : next;
                    if (value(path) !== expected) {
                        notify("The PLC did not confirm the requested state. Check the current feedback.", true);
                        return;
                    }
                    if (action === "velocity") input.setValue(null);
                    notify("Command confirmed by PLC.");
                });
            }
        }

        const subscriptions = [];
        const click = (id, handler) => subscriptions.push(hmi.EventProvider.register(id + ".onMouseClick", handler));
        for (const [action, control] of Object.entries(buttons)) {
            click(control.getId(), () => queueMicrotask(() => void execute(action)));
        }
        click("OrionLogout", () => hmi.Server.logoutEx2(true, null));
        const pages = {
            OrionOperationTab: null,
            OrionEthercatTab: "Pages/Diagnostics.content",
            OrionSettingsTab: "Pages/Settings.content"
        };
        for (const [id, page] of Object.entries(pages)) {
            click(id, () => {
                const region = get("OrionRegion");
                get("OrionConsole").setVisibility(page ? "Collapsed" : "Visible");
                region.setVisibility(page ? "Visible" : "Collapsed");
                region.setTargetContent(page);
                for (const tab of Object.keys(pages)) state(tab, tab === id ? "selected" : "");
            });
        }
        state("OrionOperationTab", "selected");
        subscriptions.push(hmi.EventProvider.register("Desktop.onDestroyed", () => {
            for (const destroy of subscriptions) destroy();
        }));
        render();
        read();
    }

    let mounted;
    function attach() {
        if (window.TCHMI_DESIGNER === true || document.body?.classList.contains("tchmi-body-designer")) return;
        const root = document.getElementById("OrionConsole");
        const hmi = window.TcHmi;
        if (root && root !== mounted && hmi?.Controls.get("OrionRegion") &&
            hmi.Controls.get("OrionVelocityInput") && hmi.Controls.get("Orion_Plc_MAIN_bAckMotors")) {
            mounted = root;
            mount(root);
        }
    }
    window.TcHmi?.EventProvider.register("onInitialized", attach);
    new MutationObserver(attach).observe(document.documentElement, { childList: true, subtree: true });
    attach();
})();
