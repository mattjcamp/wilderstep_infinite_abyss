# TODO
- Make sure that The Crystal Skull is audience worthy for itch.io before publishing the page
- Make YouTube game trailer
- Make some blog posts

# Module Generator Pre-Work
- Create spreadsheet template with all the lore we think we would use for a pre-rolled adventure. Spend time designing with LLM. Make enough for one small module. If the system works well, create a template that other people could use to fill in for us (I may hire a few writers).

# Varnfell

# Notes

## Import: 

download the Sheet as .xlsx into **resources/fragments/**, then run `npm run import-fragments` from **web/**. It writes fragments.json into the default module, prints row and Ready counts per tab, and warns about unknown tokens, missing IDs and duplicate IDs. I've already run it once, so the 90 fragments you have now are in the repo.

    npm run import-fragments 

## Test Mobile

To run over the wifi network so I can test with my phone:
    npm run dev -- -H 0.0.0.0 
and open 
    http://192.168.86.173:3000/
To find the Mac IP address: 
    ipconfig getifaddr en0

## Itch Deployment
run npm run build:itch

npm run dev:all
npm run build:manual
npm run dev:remote
npm run reindex-sprites

https://wilderstep.pages.dev
rpgmaker12345678@gmail.com (@rpgmaker12345678)
mjcampbell74@gmail.com (@matt)

### Adding New Players

Invite specific people (best for now / a trusted test group). You add their email addresses to the Access policy. Steps:

- Go to one.dash.cloudflare.com > Zero Trust → Access → Applications.
- Open your publish-API application (the one protecting …workers.dev/login).
- Open its Policies → edit the existing "Allow" policy.
- In the Include rule, add the new players' emails — either as individual Emails, or switch it to Emails ending in a domain (e.g. everyone @yourschool.edu) if you want to admit a whole group at once.
- Save

