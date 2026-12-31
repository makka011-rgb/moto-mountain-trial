# Moto Mountain Trial

[По-русски](README.ru.md)

Ride a motorcycle over a mountain course in a browser. Use the throttle to climb, ease off at the crest and tilt the bike to land on both wheels. The fastest finish in the current session is your target for the next run.

![A motorcycle cresting a hill at 34% of the course](preview.png)

## Run locally

From the folder containing `index.html`, run the following command with Python 3.

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Open [the game](http://127.0.0.1:8080/) in a browser. Press Ctrl+C in the terminal to stop the server. All game assets are bundled. The interface is in Russian.

## Controls

| Action | Keyboard | Phone in landscape |
| --- | --- | --- |
| Start or play again after finishing | Enter | Tap the track |
| Accelerate | ↑ or W | GAS |
| Brake or reverse | ↓ or S | BRAKE |
| Lean left or right | ← / → or A / D | Left and right buttons |
| Restart | Space | Tap the track after a crash |
| Toggle audio | Click SFX | Tap SFX |
| Toggle fullscreen | F | Browser controls where available |

## Explore the physics

The same hills appear on every run. To see how that affects a landing, try holding the throttle through the halfway point, then repeat the run and release it before the jump. Compare the angle of the bike as the wheels meet the ground.

For developers learning Canvas, the whole simulation lives in [game.js](game.js). Start with `createTerrain` for the seeded course, `updateBikePhysics` for wheel contact and tilt, and `render` for drawing. Change one value in `GAME_CONFIG`, reload and repeat the same section. No build step or external game engine is required.

## Report a problem

Open an issue with the browser, device, controls and distance percentage shown just before the problem. Include the steps to reproduce it and what you expected to happen.

Maintainer · [@makka011-rgb](https://github.com/makka011-rgb)

[MIT license for the code](LICENSE) · [Art and sound credits](CREDITS.md)
