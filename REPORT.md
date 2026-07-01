
# Sky Island Glider

**CS 174C Term Project** — An interactive flying game set in a floating-island world above the clouds.

| Members        | UID       |
|----------------|-----------|
| Nathan Glon    | 405917876 |
| Will Speiler   | 706512171 |
| Jack Criminger | 006027673 |
|----------------------------|


## Overall Description

In our project, the player controls a glider and navigates through a sky course made of **checkpoint rings**, **wind gusts**, and **moving obstacles**. The main challenge is keeping the glider under control while the environment pushes back: wind zones can drift you off course, obstacles interfere with your path, and you avoid floating islands within the environment to stay on course. The final product is an aerial obstacle race with smooth movement, responsive controls, and a visually aesthetic animated sky setting.


## Animation Algorithms (≥4 from class)

1. Flight Dynamics with External Forces
The glider is simulated as a rigid body integrated each frame using Euler integration (`velocity += accel * dt`, `position += velocity * dt`). Gravity applies a constant downward pull, while lift is modeled with an angle-of-attack formula: `lift = lift_strength * horiz_speed² * (0.55 + sin(pitch) * 2.6)`, so lift grows with speed and pitch angle. Drag is applied as a frame-rate-stable exponential decay (`velocity *= drag^(dt*60)`). Wind zones are axis-aligned boxes along the course- when the glider enters one, it receives a forward thrust boost and a small upward thermal force. When no pitch input is held, pitch slowly auto-levels back to zero, mimicking a trimmed glider.

2. Path-Based Animation (Obstacles & Clouds)
Moving obstacles follow a **multi-frequency sinusoidal path** around a fixed anchor on the course. Two sine waves with different frequencies and a seeded phase offset are summed for both the X and Y axes, giving each obstacle a unique looping trajectory without repeating patterns. Clouds use a simpler linear drift- each cloud’s Z position advances at a constant speed each frame, making the sky feel alive. Both systems are purely time-based (no keyframes), so they animate continuously and remain in sync with the physics step.

3. Collision Detection
Two distinct techniques handle different types of interaction. **Sphere–sphere collision** is used for obstacles: if the distance between the glider’s center and an obstacle center is less than the sum of their radii, a crash is triggered. **Ring plane-crossing detection** is used for checkpoint rings: each frame, the glider’s Z position relative to the ring plane is checked for a sign change (behind --> in front). If a crossing is detected, the exact XY position at the crossing is linearly interpolated and compared to the ring radius- if it falls within the opening, the ring is scored; otherwise it is marked missed.

4. Procedural Course & Object Placement
The entire course is regenerated from scratch each reset via `generate_course_points()`. Ring centers are placed by marching forward along the Z axis with difficulty-tuned spacing, applying a sinusoidal lateral curve for sweeping bends, and adding random vertical drift clamped to a safe altitude range. Wind zones and obstacles are then placed at fractional positions along that path (e.g., at 15%, 48%, and 80% of the course). Floating islands are scattered near every other course point using seeded randomness for reproducible layouts. Difficulty parameters control ring spacing, ring radius, obstacle count and speed, and wind zone size and boost strength.

5. Smooth Camera Follow (Exponential Interpolation)
The chase camera uses **exponential smoothing** to follow the glider without snapping. Each frame, the camera position and look target are blended toward their desired values using `alpha = 1 - exp(-7 * dt)`, which gives a physically motivated lag that feels heavy on fast moves and settles quickly on slow ones. The desired camera position orbits behind the glider in the horizontal plane, with mouse drag and scroll controls layered on top for orbit yaw/pitch and zoom. The look target always aims 7 units ahead of the glider on the horizontal plane, keeping the horizon stable during pitch maneuvers.

6. Custom GLSL Shaders (Procedural Sky & Ocean)
Two custom GLSL shaders replace static textures for the sky and ocean. The **sky shader** computes a vertical gradient blending deep blue at the zenith to a warm horizon haze, with an additive sun disk computed from the dot product of the fragment direction and sun direction. The **ocean shader** generates animated wave normals by summing multiple sine waves with different frequencies and directions on the UV plane each frame, then computes Blinn-Phong specular highlights and a Fresnel-based reflection blend— all entirely in GLSL with no texture samples.


## Progress since Mid-Way Demo

Since the midway demo, wind zones have been redesigned from simple cloudy, block-like trigger points placed along the course path into full **3D axis-aligned box volumes** with moving particles and functioning acceleration. Membership is tested each frame with an oriented bounding-box check, and entering a wind zone now continuously applies a forward boost along the glider's heading and a steady upward thermal force each frame, making navigation through them feel like a persistent environmental force rather than a snap. The overall flight physics were also significantly reworked- lift, gravity, drag, and steering forces were re-tuned to produce a more natural gliding feel with meaningful pitch control, rather than a quick, unrealistic decent that did not allow for real progression throughout the course.

On the visual side, textures and shading were improved across the board: islands and rocks now use proper UV-mapped textures with Phong lighting (whereas before, they were lackluster, translucent cube models with no detail), and trees (with both pine and round-canopy varieties) were added as procedurally placed decorations on the floating islands, complete with bark and foliage materials. The UI now has a dedicated HUD showing live ring count, score, and elapsed time, along with full-screen overlay screens for the 'Game Over' and 'Course Complete' states that display the final score and allow quick replay or switching between the easy, medium, and hard difficulties. Lastly, obstacle collision and path animation were fully implemented: obstacles now follow multi-frequency sinusoidal paths around anchor points on the course, and collision detection triggers a crash and game-over state when the glider makes contact.


## Conclusion

The Sky Island Glider game successfully combines multiple animation and simulation techniques into a cohesive, interactive experience. By layering physically motivated flight dynamics, procedural course generation, path-based obstacle animation, and real-time collision detection, our project utilizes classical animation algorithms from class to create visually-stimulating gameplay. The custom GLSL shaders and camera smoothing implementations further reinforce the smooth visual feel of soaring through a living sky world. Overall, our project met its goals of delivering a visually clean, glitch-free game with responsive controls and a scalable difficulty system; the iterative improvements made since the midway demo reflect both the progress made in terms of technical implementation and the player's experience over the course of development.
