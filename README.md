# 🌸 Bloom or Bug

A fast-paced arcade slicing game — slice the flowers, dodge the bugs, and chase the high score. Built with React, TypeScript, and HTML5 Canvas, with online leaderboards powered by Supabase.

**🎮 [Play the live game here](https://your-netlify-url.netlify.app)** *(replace with your actual Netlify URL)*

## Gameplay

- Slice **flowers** to score points and build your combo
- Avoid slicing the **bugs** — they'll cost you a life
- Chain combos for bonus points and rack up the highest score you can
- Compete for a spot on the global leaderboard, tracked by accuracy, best combo, and reaction time

## Tech Stack

- **React 18** + **TypeScript**
- **Vite** for build tooling
- **Tailwind CSS** for styling
- **HTML5 Canvas** for game rendering
- **Supabase** for the scores/leaderboard backend
- **Lucide React** for icons

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v18 or later recommended)
- npm (comes with Node.js)

### Installation

1. Clone the repository
   ```bash
   git clone https://github.com/keegans0/Bloom-or-Bug.git
   cd Bloom-or-Bug
   ```

2. Install dependencies
   ```bash
   npm install
   ```

3. Set up environment variables

   Create a `.env` file in the project root with your Supabase credentials:
   ```
   VITE_SUPABASE_URL=your-supabase-project-url
   VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
   ```

   You can find these in your Supabase project under **Settings → API**.

4. Run the development server
   ```bash
   npm run dev
   ```

   The game will be available at `http://localhost:5173` (or whichever port Vite assigns).

### Building for Production

```bash
npm run build
```

The optimized production build will be output to the `dist/` folder.

## Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the local development server |
| `npm run build` | Build the app for production |
| `npm run preview` | Preview the production build locally |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Run TypeScript type checking |

## Database Setup

This project uses Supabase for storing scores and player state. The SQL migration for the required tables lives in `supabase/migrations/`. Run it against your own Supabase project to set up the schema before connecting your `.env` credentials.

## Deployment

This project is deployed on [Netlify](https://netlify.com). To deploy your own copy:

1. Connect your GitHub repo to Netlify
2. Set the build command to `npm run build` and publish directory to `dist`
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as environment variables in Netlify's site settings
4. Deploy — Netlify will auto-rebuild on every push to `main`

## License

This project is currently unlicensed. Add a license of your choice if you plan to share or open-source this code.
