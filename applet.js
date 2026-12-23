const Applet = imports.ui.applet;
const Main = imports.ui.main;
const Mainloop = imports.mainloop;
const PopupMenu = imports.ui.popupMenu;
const Util = imports.misc.util;

// `timeout` so a hung agent cannot stop the polling.
const CLI = ["timeout", "10", "/usr/bin/p81-helper-daemon", "ctl"];
const POLL_SECONDS = 10;
const FAST_POLL_MS = 30000; // poll every second for this long after a click

class Perimeter81Applet extends Applet.IconApplet {
    constructor(orientation, panelHeight, instanceId) {
        super(orientation, panelHeight, instanceId);
        this._fastUntil = 0;
        this._timer = 0;
        this._removed = false;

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

    _refresh(callback) {
        this._run(["vpn-status"], status => {
            this._show(status);
            this._schedule();
            if (callback) callback(status);
        });
    }

    _schedule() {
        if (this._timer) Mainloop.source_remove(this._timer);
        const seconds = Date.now() < this._fastUntil ? 1 : POLL_SECONDS;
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

        this.set_applet_icon_symbolic_name(connected ? "network-vpn" : "network-vpn-disconnected");
        this.set_applet_tooltip(`Perimeter81: ${network || state}`);
        const color = /prod/i.test(network || "") ? "#c01c28" : "#26a269"; // red for prod, green otherwise
        this.actor.set_style(connected ? `background-color: ${color}; color: white;` : null);
    }

    on_applet_clicked() {
        if (this.menu.isOpen) {
            this.menu.close();
            return;
        }
        this._refresh(status => this._run(["get-networks"], networks => {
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
        for (const { id, name } of [...networks.privateNetworks, ...networks.publicNetworks]) {
            // set-network does the whole switch: disconnect, select, connect.
            const item = this.menu.addAction(name, () => this._change(["set-network", id]));
            item.setShowDot(status.Status === "connected" && status.Network === name);
        }
        if (status.Status !== "disconnected") {
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this.menu.addAction("Disconnect", () => this._change(["vpn-disconnect"]));
        }
    }

    _change(args) {
        this._fastUntil = Date.now() + FAST_POLL_MS;
        this._run(args, reply => {
            if (!reply) Main.notifyError("Perimeter81", `${args[0]} failed`);
            this._refresh();
        });
    }

    on_applet_removed_from_panel() {
        this._removed = true;
        if (this._timer) Mainloop.source_remove(this._timer);
        this._timer = 0;
    }
}

function main(metadata, orientation, panelHeight, instanceId) {
    return new Perimeter81Applet(orientation, panelHeight, instanceId);
}
