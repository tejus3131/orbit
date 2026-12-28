# Move the production database to Mumbai

**Type:** Plan  
**Status:** Draft  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-28  
**Last reviewed:** 2026-12-28  
**Last verified:** 2026-12-28  
**Describes:** target (nothing has moved)  
**Review trigger:** the move is scheduled, or Supabase changes how regions work  
**Purpose:** Move the data closer to the people who use Orbit, on a weekend, with a way back.

## Where it is now

Production is in Seoul (`ap-northeast-2`), preview in Tokyo (`ap-northeast-1`).
Mumbai is `ap-south-1`. Supabase cannot change the region of a project, so a move
means a new project and a copy of the data.

The app runs near its database ([ADR-0027](../decisions/0027-smart-placement.md)),
so most of the gain is for people in or near India. **Measure it first:** compare
page and save times from India against an empty test project there.

## The order

**Before the weekend**

1. The maintainer creates the new project in Mumbai. Check that the plan allows
   one more project.
2. The maintainer copies the settings that a data copy does not include: sign-in
   providers and their secrets, email settings, allowed addresses, keys.
3. Rehearse with a copy: roles, schema, data, files, functions, realtime. Count the
   rows in both. Sign in with every method, a passkey included.
4. Find out whether people stay signed in. If not, tell them before the move.

**On the weekend**

1. Tell people, then stop changes in the old project.
2. Take the final copy and compare the counts again.
3. The maintainer replaces the addresses and keys in GitHub and Cloudflare, and
   the return address at Google and GitHub sign-in.
4. Release, then test: sign in, a change seen in two browsers, a file, an agent, an
   email.

The rehearsal tells how long this takes. Plan the notice from that, not from a guess.

## The way back

Until people make changes in the new project, going back means putting the old
addresses and keys in again and releasing. After that, new changes would be lost. So
test before you open it, and keep the old project, untouched, for two weeks.

## Preview

Preview can stay in Tokyo. Moving it first is a good rehearsal for the steps.
