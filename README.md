# Perimeter81 applet for Cinnamon

Shows the Perimeter81 (Harmony SASE / Check Point SASE) VPN status in the Cinnamon panel and switches networks from its menu. Unofficial, not affiliated with Check Point.

![Connecting to a network from the panel menu](docs/demo.gif)

- Colored icon: connected. Green by default; right-click > Configure sets a color per network.
- Spinning icon: connecting, disconnecting or switching.
- Dimmed icon: not connected. The tooltip has the network name or the state.

Pick the color of each network in the settings:

![Settings window with a color button for each network](docs/settings.png)

Needs the Perimeter81 Linux agent. The applet runs `/usr/bin/p81-helper-daemon ctl` and stores no credentials. Tested with Cinnamon 6.6.9 and agent 10.2.1.

## Install

```sh
git clone https://github.com/AgustinRamiroDiaz/cinnamon-perimeter81 ~/.local/share/cinnamon/applets/perimeter81@AgustinRamiroDiaz
```

Then add "Perimeter81" to the panel from System Settings > Applets.

If the menu says "Agent not responding", open the Perimeter81 app: that starts its service.

## License

[MIT](LICENSE)
