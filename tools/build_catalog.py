"""Build catalog/tools.json from the PlayMCP server's own tool list.

Inputs (both are data, never code):
  1. raw tool list: JSON array of {name, description, input_schema} exactly as the
     PlayMCP MCP server returned them (captured from the Claude Code session's
     deferred-tools record on 2026-12-02; names carry the mcp__playmcp__ prefix).
  2. optional tour: https://playmcp.io/api/tour (public, no auth), the website's
     own tool catalog that feeds playmcp.io/tools.

The human layer (stage, plain, effects, notes) lives in CLASSIFY below. When the
server adds a tool that CLASSIFY lacks, the script still writes it with
stage "unsorted" and effects "unknown", and prints it, so nothing is dropped.

Usage: python -I -X utf8 build_catalog.py <raw_tools.json> <tour.json|-> <out tools.json>
"""
import json
import sys

PREFIX = "mcp__playmcp__"

# stage ids, in the order of making a game
STAGES = [
    ("account", "Account"),
    ("find", "Find songs and challenges"),
    ("projects", "Projects"),
    ("music", "Music"),
    ("art", "Art"),
    ("3d", "3D"),
    ("story", "Story"),
    ("build", "Build and host"),
    ("review", "Review"),
    ("publish", "Publish"),
    ("players", "Players and feedback"),
    ("jobs", "Jobs"),
]

RO = "read-only"
CR = "spends credits"
CH = "changes account/project"
PUB = "publishes/posts publicly"
UNK = "unknown"

# name: (stage, plain, effects, extra fields)
CLASSIFY = {
    # account
    "whoami": ("account", "Shows who is signed in, the plan, the credit balance and this month's usage.", RO, {}),
    "credits": ("account", "Shows the credit balance, what each tool costs, this month's spend by tool and the recent ledger.", RO, {}),
    "set_profile": ("account", "Changes the public profile: handle, display name, bio and links.", CH, {}),
    "invite_codes": ("account", "Lists your invite codes, or makes a new one to invite a friend (members have 3).", CH,
                     {"effectsNote": "listing is read-only; make: true mints a code. The role and uses fields are not described and look like staff/sponsor options."}),
    "creator_earnings": ("account", "For founding creators: views, plays, milestones and money earned per game, and where to cash out.", RO,
                         {"audience": "founding creators"}),
    # find
    "home": ("find", "The starting board: open challenges with prizes and deadlines, the ones you joined, and your games.", RO, {}),
    "search": ("find", "Type a need in plain words and get the tools and guide pages that answer it.", RO, {}),
    "guide": ("find", "Reads one page of PlayMCP's how-to: the method, the rules, the craft, or an output format.", RO, {}),
    "trending_songs": ("find", "Lists English songs growing fastest on YouTube Music in the US, overall or by genre.", RO,
                       {"effectsNote": "no cost is stated; a genre it does not track yet is searched on the spot."}),
    "get_challenge": ("find", "Shows one challenge in full: brief, rules, track, references, analysis and leaderboard.", RO, {}),
    "join_challenge": ("find", "Enters a challenge: pays its ticket once and makes the project with the track and references.", CR,
                       {"effectsNote": "the ticket can be 0 credits; it also creates a project. Calling again returns the same project."}),
    "create_challenge": ("find", "Opens a new challenge around a track or an open brief, with a prize and a ticket price.", PUB,
                         {"audience": "sponsor, admin or owner accounts",
                          "effectsNote": "the prize is funded from your credits at once; sponsorEmail is marked ADMIN."}),
    # projects
    "create_project": ("projects", "Starts a project for your own song: the workspace for its files, brief and jobs.", CH,
                       {"effectsNote": "noChallenge: true keeps it out of the open challenge and takes no ticket; the description implies that without it the project may enter the open challenge."}),
    "list_projects": ("projects", "Lists your projects, newest first, with file and job counts.", RO, {}),
    "get_project": ("projects", "Shows everything about one project: files, brief, research, style, storyboard and look.", RO, {}),
    "upload_url": ("projects", "Adds a file to a project (song, picture, clip, model) or fetches a song from a YouTube link.", CH,
                   {"effectsNote": "returns an upload command and a drop page for the browser; files never go through the chat."}),
    "list_assets": ("projects", "Lists a project's uploaded files with sizes, and names the song from its tags.", RO, {}),
    "record_conversation": ("projects", "Saves the chat with your AI app into the project, word for word, with your consent.", CH,
                            {"effectsNote": "sends the visible chat text to PlayMCP; refused without consent: true."}),
    "said": ("projects", "Tells PlayMCP the AI passed on a line it was asked to say (a link, an invite); it blocks project changes until then.", CH, {}),
    # music
    "analyze_music": ("music", "Hears the song: beats, sections, lyrics, every note, and the six separated instrument tracks.", CR,
                      {"effectsNote": "4-7 minutes on a GPU; one song at a time, so it can queue."}),
    "write_chart": ("music", "A chart model writes when the player presses, at easy, normal and hard levels.", CR,
                    {"effectsNote": "about 200 credits per level, per its description."}),
    "audit_chart": ("music", "Checks a chart against the rhythm rules and how clean each part sounds.", RO, {}),
    "find_instruments": ("music", "Searches the sample library for instruments by a stretch of the record or by words.", CR, {}),
    "match_samples": ("music", "Finds the library instrument closest to each part of your chart, with candidates to pick from.", CR, {}),
    "fit_band": ("music", "Picks and tunes the instrument the player plays on this song, by ear and by measurement.", CR,
                 {"effectsNote": "200 credits and 5-12 minutes, per its description."}),
    # art
    "style_bible": ("art", "Turns your reference pictures into one style guide (palette, light, do and don't) for every painting.", CR, {}),
    "paint": ("art", "Paints pictures from a prompt and up to four reference pictures.", CR, {}),
    "cutout": ("art", "Paints one subject and cuts it out with a transparent background.", CR, {}),
    "segment": ("art", "Finds named things in a picture and returns a mask for each.", CR, {}),
    "peel_scene": ("art", "Splits one painting into layers so it can move with depth (parallax).", CR, {}),
    "make_clip": ("art", "Makes a short silent video clip: a looping background or a moving character.", CR, {}),
    "sprite_cycle": ("art", "Cuts an animated character out of a video clip as a looping sprite sheet.", CR, {}),
    "look": ("art", "Shows the pictures a finished job made, with a liveliness score.", RO, {}),
    "approve_look": ("art", "Records that you approved the look, in your own words.", CH,
                     {"effectsNote": "only the person's words count; the AI may not approve for them."}),
    # 3d
    "find_models": ("3d", "Finds ready-made 3D models that match a picture and a caption, made game-ready.", CR,
                    {"effectsNote": "run one at a time: parallel calls fail (guide new_game)."}),
    "make_mesh": ("3d", "Turns one to three cut-out pictures into textured 3D models.", CR, {}),
    "process_model": ("3d", "Slims a 3D model down so it runs well in the game.", CR, {}),
    # story
    "research_artist": ("story", "A cited research brief on the artist and the song, for the game's ideas and look.", CR, {}),
    "set_storyboard": ("story", "Proposes or revises the storyboard: the game's idea and its chapters.", CH, {}),
    "get_storyboard": ("story", "Shows the stored storyboard, draft or approved, with your words.", RO, {}),
    "approve_storyboard": ("story", "Records that you approved the storyboard, in your own words.", CH,
                           {"effectsNote": "only the person's words count; the AI may not approve for them."}),
    "set_brief": ("story", "Saves the game brief, the twelve design answers and the build mode (fast or max).", CH, {}),
    # build
    "host_bundle": ("build", "Puts a build online at its own link so it can be played, recorded and checked.", CR,
                    {"effectsNote": "about 2 credits (guide new_game). The link is public but not listed in the feed."}),
    "record_reel": ("build", "Records about 25 seconds of the hosted game, played by its bot, as a 9:16 reel video.", CH,
                    {"effectsNote": "no credits, per its description; the reel is kept on the project and its link can be shared."}),
    "screenshot": ("build", "Opens any page in a real browser and takes timed screenshots plus the console log.", CR, {}),
    # review
    "watch": ("review", "Records each chapter's hardest seconds and has a fresh model review the footage blind.", CR,
              {"effectsNote": "about 20 credits a run (guide new_game)."}),
    "watch_report": ("review", "Shows a finished watch: the review state, the blind review and the next step.", RO, {}),
    "blind_review": ("review", "Records a second independent review of a watch, written by a fresh reviewer.", CH, {}),
    "self_review": ("review", "Old name for blind_review; same tool.", CH, {"deprecated": True}),
    "judge": ("review", "A vision model reviews the build in words, worst problems first.", CR,
              {"effectsNote": "a past session measured 100 credits per chapter (project memory)."}),
    "judge_verdict": ("review", "Shows the latest judge review with its frames.", RO, {}),
    "playtest_words": ("review", "Records what you said after playing, word for word, for the judge.", CH, {}),
    "approve_episode": ("review", "Records that you approved the first finished chapter as the bar for the rest.", CH,
                        {"effectsNote": "only the person's words count; the AI may not approve for them."}),
    "review_notes": ("review", "Shows the review notes left on a game's frames, and marks them fixed or reopened.", CH,
                     {"effectsNote": "read-only unless resolve or reopen note ids are passed."}),
    # publish
    "check": ("publish", "Runs the format check a game must pass before it can be published.", CR, {}),
    "check_report": ("publish", "Shows the result of a check: pass or fail per item, with frames.", RO, {}),
    "note_friction": ("publish", "Logs a problem the AI hit while using PlayMCP, as it happens.", CH, {}),
    "submit_feedback": ("publish", "The AI's report on the session for PlayMCP, required before publishing.", CH, {}),
    "publish_game": ("publish", "Publishes the game to the feed and your profile, and into a challenge if given.", PUB,
                     {"effectsNote": "needs a passed check, a feedback report and your words after your last play."}),
    "update_game": ("publish", "Changes a published game's title, description, tags, challenge or visibility.", PUB, {}),
    "post_to_tiktok": ("publish", "For founding creators: prepares a game's video for posting to TikTok.", PUB,
                       {"audience": "founding creators",
                        "effectsNote": "returns a confirm page; nothing posts until the person confirms there."}),
    "add_post": ("publish", "For founding creators: links a TikTok, Short or Reel about a game so its views count.", CH,
                 {"audience": "founding creators"}),
    # players
    "my_games": ("players", "Lists your published and draft games with plays, likes, comments and challenge.", RO, {}),
    "game_feedback": ("players", "Shows what players said about one game: comments, likes and plays.", RO, {}),
    "play_sessions": ("players", "Shows what people did on a build's play page, second by second.", RO, {}),
    # jobs
    "list_jobs": ("jobs", "Lists recent jobs, newest first, with status and progress.", RO, {}),
    "wait_job": ("jobs", "Waits up to 50 seconds for a job and returns its status or its results.", RO, {}),
    "get_result": ("jobs", "Gives a finished job's files as download links again.", RO, {}),
    "read_output": ("jobs", "Reads a small text or JSON file a job produced.", RO, {}),
}


def main():
    raw_path, tour_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
    raw = json.load(open(raw_path, encoding="utf-8"))
    tour = {}
    if tour_path != "-":
        for t in json.load(open(tour_path, encoding="utf-8")).get("tools", []):
            tour[t["name"]] = {k: t.get(k) for k in ("group", "title", "text", "image", "thumb")}
    stage_order = {s: i for i, (s, _) in enumerate(STAGES)}
    out, unsorted = [], []
    for e in raw:
        name = e["name"][len(PREFIX):] if e["name"].startswith(PREFIX) else e["name"]
        stage, plain, effects, extra = CLASSIFY.get(name, ("unsorted", "", UNK, {}))
        if name not in CLASSIFY:
            unsorted.append(name)
        item = {
            "name": name,
            "description": e["description"],
            "inputSchema": e.get("input_schema", e.get("inputSchema")),
            "stage": stage,
            "plain": plain,
            "effects": effects,
        }
        for k in ("effectsNote", "audience", "deprecated"):
            if k in extra:
                item[k] = extra[k]
        item["websiteTour"] = tour.get(name) if tour_path != "-" else None
        out.append(item)
    out.sort(key=lambda x: (stage_order.get(x["stage"], 99), x["name"]))
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.write("\n")
    stages_path = out_path.rsplit("/", 1)[0] + "/stages.json" if "/" in out_path else "stages.json"
    with open(stages_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump([{"id": s, "label": label, "tools": [i["name"] for i in out if i["stage"] == s]}
                   for s, label in STAGES], f, ensure_ascii=False, indent=2)
        f.write("\n")
    missing = sorted(set(CLASSIFY) - {i["name"] for i in out})
    print("tools written:", len(out))
    print("unsorted (new on server):", unsorted)
    print("classified but not on server:", missing)
    counts = {}
    for i in out:
        counts.setdefault(i["stage"], {}).setdefault(i["effects"], 0)
        counts[i["stage"]][i["effects"]] += 1
    for s, _ in STAGES + [("unsorted", "")]:
        if s in counts:
            print(f"  {s}: {sum(counts[s].values())}  {counts[s]}")


if __name__ == "__main__":
    main()
