# Sky Island Glider

**CS 174C Term Project** — An interactive flying game set in a floating-island world above the clouds.

**Repository:** [https://github.com/nathanglon/CS174C_Final_Sky_Island](https://github.com/nathanglon/CS174C_Final_Sky_Island)

## Team

| Name           | UID       |
|----------------|-----------|
| Nathan Glon    | 405917876 |
| Will Speiler   | 706512171 |
| Jack Criminger | 006027673 |

## Project Requirements

- Web-based app running in the browser with an animated scene.
- HTML + JavaScript; optionally GLSL for shaders.
- Based on the tiny-graphics library repo; runs in latest Chrome.
- At least 4 animation algorithms supporting one coherent theme (see list above).
- User interaction and a visually clean, glitch-free look.

## How to Run

1. **Serve the project over HTTP** (required for ES modules). From the project root:
   ```bash
   python3 server.py
   ```
   Or use the repo’s `host.command` / `host.bat` if you prefer.

2. Open Chrome and go to: **http://localhost:8000** (or the port printed by the server).

3. **Controls:**
   - **W / S** — Pitch (nose up / down)
   - **A / D** — Yaw (turn left / right)
   - **Space** — Thrust / climb
   - **R** — Reset glider to start



