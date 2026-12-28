---
title: "How to teach your AI agent your fighting style: my game-building playbook"
date: "2026-12-27"
excerpt: "My version of a game-building playbook you can hand straight to your AI coding agent. Feed it your own gameplay clips, have it study spacing, contact, dodge timing, and parry rhythm, and let it write the combat spec and the shot list for your next recordings."
category: "ships"
keywords: ["ai game development playbook", "build a game with ai", "gameplay clips combat design", "coding agent prompt", "opus 5.6 unreal", "unreal mcp", "omp tern", "souls-like game ai"]
---

I'm Shawn. I was a plumber for 12 years, then an SDR, and now I'm a GTM engineer. I have zero traditional game dev background.

Over the holidays I've been building Friday Deploy, a Souls-like meets Sonic game in Unreal. The first C++ commit landed on December 24, and by the next day there was a finished app with two bosses, about 16,000 lines of C++.

This is my version of a game-building guide you can hand to your own model. Copy the prompt block near the bottom, paste it into your AI coding agent, and it will run the same gameplay-clip combat-study workflow I use.

## My setup

**OMP with Tern in the terminal.** OMP lets me switch models on the fly, spin up agent swarms, and manage rate limits and effort levels cleanly. It works like a personal OpenRouter across my ChatGPT account, my Cursor account, and my Claude accounts.

**The machines.** My 24 GB Mac mini M4 Pro runs headless next to my 48 GB 16-inch MacBook Pro, so background agent work keeps moving while I build.

**The model and engine.** Opus 5.6 builds the game, and I connect it to Unreal through Unreal MCP. On December 25, Opus 5.6 ran for 14 hours straight building the game with zero drift.

You can run this playbook with whatever agent and engine you already use. The workflow is about what you feed the agent.

## The core idea: feed your agent your own gameplay

If you're building a game with AI, the biggest unlock I found is feeding the agent your own gameplay clips. I wish I did this from day one.

Your own PlayStation recordings work, ideally at 60fps. YouTube fights work too, like Let Me Solo Her, Phantom Blade, Elden Ring, and Sekiro. Reference screenshots help as well.

When the agent studies how you actually play, your fighting style goes straight into the combat architecture and design. It picks up spacing, timing, and feel from real footage, which is hard to describe in text.

If you're a gamer, you probably already have this footage on your PlayStation, or you can pull fights from YouTube.

## The playbook, step by step

### Step 1: Collect your clips

- Record your own fights on PlayStation at 60fps if you can. My first clip was 30fps, and the agent asked for 60.
- Grab YouTube fights that show the combat feel you want.
- Add reference screenshots of weapons, armor, arenas, or UI you like.
- Drop everything into one folder the agent can read, like your Downloads folder.

### Step 2: Have the agent turn clips into contact sheets

Ask the agent to pull frames from each clip and lay them out as contact sheets. A contact sheet lets it look at a whole exchange frame by frame, which is how it studies timing.

### Step 3: Have the agent study the combat

Tell it what to look for:

- **Spacing.** How far apart the fighters stand, and whether they part after an exchange. In the Phantom Blade footage I shared, fighters fought for about 5 seconds, then stood several body lengths apart.
- **Weapon contact.** Where the blades meet, and the flash or spark at contact.
- **Openings.** When a fighter is open to a hit after an attack.
- **Dodge timing.** When the dodge starts relative to the attack, studied at 60fps.
- **Giant fights.** Where the player stands relative to a giant's legs, and how the giant keeps its distance.
- **Materials and UI.** Layers like cloth over leather over metal, and how clearly a weapon page explains its combo string, damage, and guard break.

Ask it to take how the combat works and apply that to your game.

### Step 4: Have the agent listen to the fight

For parry-heavy games like Sekiro, the sound carries the rhythm. Ask the agent to pull blade clang timing in milliseconds from the audio track. In my Sekiro Genichiro clip, that audio was 48 kHz.

From that it can map:

- The string rhythm of chained attacks
- Deflect timing
- Spark position and size
- Both blades' poses at contact, recoil, and posture
- How a block with the guard differs from a deflect
- Mikiri spacing and jumping over sweeps

### Step 5: Have the agent write a combat spec

All of that goes into a spec file your build agents can read. Mine became PARRY.md, the parry spec for my game. Yours can be named for whatever system you're building, like DODGE.md or COMBO.md.

### Step 6: Have the agent write your shot list

Once it has studied your clips, ask the agent for a shot list of the exact next clips to record. Mine asked for:

- An Elden Ring fight against a giant
- A parry-only minute against a duelist my size
- Each of my weapons once with its full combo string, against normal enemies
- The same enemy hit by a colossal weapon and by a light weapon, to compare hitstop
- Fights in water and on stairs
- An arena I love, where things break or I use the levels

For extra clips like Stellar Blade fights, it suggested an unlisted YouTube playlist holding all of them.

Then record those clips and feed them back in. Each round gives the agent better footage of how you play.

### Step 7: Set up weapons so anyone can add one

The goal I'm building toward is that anyone can add a weapon to the game. The structure is one folder per weapon, holding:

- Its model
- Its combo string
- Its numbers
- Its sound
- A short guide
- A test that says whether the weapon is fair

Fork it, drop your weapon in, play.

## The prompt block

Paste this into your AI coding agent, along with your clips.

```text
You are helping me build my game. I want the combat to match how I actually play.

Inputs
- I will put gameplay clips and reference screenshots in a folder and tell you where it is.
- Clips can be my own recordings, ideally at 60fps, or fights from YouTube.

Step 1: Inventory
- List every clip and screenshot you find, with its length, resolution, and frame rate.
- Tell me which clips best show the combat feel, and why.

Step 2: Contact sheets
- Pull frames from each chosen clip and lay them out as contact sheets.
- Save the contact sheets in a folder next to the clips.

Step 3: Combat study
- Study the contact sheets frame by frame and write down:
  - Spacing: how far apart the fighters stand, and whether they part after each exchange
  - Weapon contact: where the weapons meet, and any flash or spark at contact
  - Openings: when a fighter is open to a hit
  - Dodge timing: when the dodge starts relative to the attack
  - Giant fights: where the player stands relative to the giant, and how the giant keeps its distance
  - Materials and UI: armor and cloth layers, and how weapon pages explain combos and damage
- Take how the combat works and apply it to my game.

Step 4: Audio rhythm
- Pull the audio from each clip.
- Find the blade clangs and measure the time between them in milliseconds.
- Use that rhythm to describe attack chains, deflect timing, and parry windows.

Step 5: Combat spec
- Write everything into a spec file named for the system, like PARRY.md, DODGE.md, or COMBO.md.
- Include spacing, contact, timing, rhythm, and posture notes, plus clear rules my build can follow.
- Compare the spec to how combat currently works in my game, and list what should change.

Step 6: Shot list
- Write a shot list of the next clips I should record, a minute or two each.
- Be specific: which game, which enemy or boss, which weapon, and what to focus on.
- Include giant fights, a parry-only duel, each weapon's full combo string, hitstop comparisons between heavy and light weapons, and arena or level fights where things break.
- Tell me the frame rate to record at.

Step 7: Weapon folders
- Propose a structure with one folder per weapon, holding its model, combo string, numbers, sound, a short guide, and a test that says whether the weapon is fair.
- Make it so anyone can fork the project, drop in a weapon folder, and play.

Rules
- Ask me before changing gameplay code.
- Show me the spec and the shot list before moving on.
```

## Why this matters if you're a gamer

I still love AAA games and what studios build over multi-year projects.

And there's something special about building your own game, playing it, and then making it better yourself. You can change a boss or a mechanic on your own, with no waiting for an update and no paid download pack.

Feed your agent your own fights, and your game starts to play the way you do.
