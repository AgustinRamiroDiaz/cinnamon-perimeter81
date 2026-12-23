const { Clutter, St } = imports.gi;
const Applet = imports.ui.applet;
const Main = imports.ui.main;
const Mainloop = imports.mainloop;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Util = imports.misc.util;

// `timeout` so a hung agent cannot stop the polling.
const CLI = ["timeout", "10", "/usr/bin/p81-helper-daemon", "ctl"];
const POLL_SECONDS = 10;
const CHANGE_TIMEOUT_MS = 30000; // stop the loading animation if a change takes longer

class Perimeter81Applet extends Applet.IconApplet {
    constructor(metadata, orientation, panelHeight, instanceId) {
        super(orientation, panelHeight, instanceId);
        this._pending = null; // the change in progress: { network (null to disconnect), until }
        this._loading = false;
        this._timer = 0;
        this._removed = false;

        // "network" and "color" are what the settings window edits; "colors" keeps the color of every network.
        this.settings = new Settings.AppletSettings(this, metadata.uuid, instanceId);
        this.settings.bind("network", "network", this._onNetworkPicked);
        this.settings.bind("color", "color", this._onColorPicked);
        this.settings.bind("colors", "colors");

        this.menuManager = new PopupMenu.PopupMenuManager(this);
        this.menu = new Applet.AppletPopupMenu(this, orientation);
        this.menuManager.addMenu(this.menu);

        this._refresh();
    }

    // Calls back with the parsed reply, or null if the agent did not answer.
    _run(args, callback) {
        Util.spawnCommandLineAsyncIO(null, (stdout, stderr, exitCode) => {
            if (this._removed) return;
            let reply = null;
            try {
                if (exitCode === 0) reply = JSON.parse(stdout);
            } catch (e) {
                global.logError(`perimeter81@az: bad reply to ${args[0]}: ${e.message}`);
            }
            callback(reply);
        }, { argv: [...CLI, ...args] });
    }

    _onNetworkPicked() {
        this.color = this._colorOf(this.network);
    }

    _onColorPicked() {
        this.colors = { ...this.colors, [this.network]: this.color };
        this._refresh();
    }

    _colorOf(network) {
        return this.colors[network] || this.settings.getDefaultValue("color");
    }

    // Calls back with the networks, or null. Also fills the dropdown of the settings window.
    _loadNetworks(callback) {
        this._run(["get-networks"], reply => {
            const networks = reply && [...reply.privateNetworks, ...reply.publicNetworks];
            if (networks && networks.length) {
                const options = Object.fromEntries(networks.map(({ name }) => [name, name]));
                if (JSON.stringify(options) !== JSON.stringify(this.settings.getOptions("network")))
                    this.settings.setOptions("network", options);
                if (!(this.network in options)) {
                    this.network = networks[0].name;
                    this._onNetworkPicked();
                }
            }
            if (callback) callback(networks);
        });
    }

    _refresh(callback) {
        this._run(["vpn-status"], status => {
            if (status && !this.network) this._loadNetworks();
            this._show(status);
            this._schedule();
            if (callback) callback(status);
        });
    }

    _schedule() {
        if (this._timer) Mainloop.source_remove(this._timer);
        const seconds = this._loading ? 1 : POLL_SECONDS;
        this._timer = Mainloop.timeout_add_seconds(seconds, () => {
            this._timer = 0;
            this._refresh();
            return false;
        });
    }

    _show(status) {
        const state = status ? status.Status : "agent not responding";
        const connected = state === "connected";
        const network = connected ? status.Network || "connected" : null;

        // Between two networks the agent briefly reports the old one or "disconnected", so wait for the target.
        const target = this._pending && this._pending.network;
        const reached = target ? network === target : state === "disconnected";
        if (this._pending && (reached || Date.now() > this._pending.until)) this._pending = null;

        if (this._pending || (status && !["connected", "disconnected"].includes(state))) {
            this._startLoading(!this._pending ? state : target ? `connecting to ${target}` : "disconnecting");
            return;
        }
        this._stopLoading();
        this.set_applet_icon_symbolic_name(connected ? "network-vpn" : "network-vpn-disconnected");
        this.set_applet_tooltip(`Perimeter81: ${network || state}`);
        this.actor.set_style(connected ? `background-color: ${this._colorOf(network)}; color: white;` : null);
    }

    _startLoading(text) {
        this.set_applet_tooltip(`Perimeter81: ${text}…`);
        if (this._loading) return;
        this._loading = true;
        this.actor.set_style(null);
        this.set_applet_icon_symbolic_name("process-working");
        this._applet_icon.set_pivot_point(0.5, 0.5);
        this._applet_icon.ease({
            rotation_angle_z: 360,
            duration: 1000,
            mode: Clutter.AnimationMode.LINEAR,
        });
        // ease() ignores repeatCount for names with two underscores. No transition if animations are off.
        const spin = this._applet_icon.get_transition("rotation-angle-z");
        if (spin) spin.set_repeat_count(-1);
    }

    _stopLoading() {
        if (!this._loading) return;
        this._loading = false;
        this._applet_icon.remove_all_transitions();
        this._applet_icon.rotation_angle_z = 0;
    }

    on_applet_clicked() {
        if (this.menu.isOpen) {
            this.menu.close();
            return;
        }
        this._refresh(status => this._loadNetworks(networks => {
            this._buildMenu(status, networks);
            this.menu.open(true);
        }));
    }

    _buildMenu(status, networks) {
        this.menu.removeAll();
        if (!status || !networks) {
            this.menu.addMenuItem(new PopupMenu.PopupMenuItem("Agent not responding", { reactive: false }));
            return;
        }
        for (const { id, name } of networks) {
            // set-network does the whole switch: disconnect, select, connect.
            const item = this.menu.addAction(name, () => this._change(["set-network", id], name));
            const color = `background-color: ${this._colorOf(name)}; border-radius: 3px; width: 12px; height: 12px;`;
            item.addActor(new St.Bin({ style: color, y_align: Clutter.ActorAlign.CENTER }), { position: 0, span: 0 });
            item.setShowDot(status.Status === "connected" && status.Network === name);
        }
        if (status.Status !== "disconnected") {
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this.menu.addAction("Disconnect", () => this._change(["vpn-disconnect"], null));
        }
    }

    _change(args, network) {
        this._pending = { network, until: Date.now() + CHANGE_TIMEOUT_MS };
        this._startLoading(network ? `connecting to ${network}` : "disconnecting");
        this._run(args, reply => {
            if (!reply) {
                this._pending = null;
                Main.notifyError("Perimeter81", `${args[0]} failed`);
            }
            this._refresh();
        });
    }

    on_applet_removed_from_panel() {
        this._removed = true;
        this._stopLoading();
        if (this._timer) Mainloop.source_remove(this._timer);
        this._timer = 0;
        this.settings.finalize();
    }
}

function main(metadata, orientation, panelHeight, instanceId) {
    return new Perimeter81Applet(metadata, orientation, panelHeight, instanceId);
}
