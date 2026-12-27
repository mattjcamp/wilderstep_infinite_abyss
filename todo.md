# TODO
- Rethink the scope of the generated stories, creating an entire randomly gernerated world with stories is a bit much. Right now we can create what is effectively a side-quest, but even those are very disconnected. We may be better off using the story generators as a starting point rather than an independent story engine.
- Rethink how the random dungeons work by creating a standard tileset with graphics etc. Make more intentional design choices for rooms..

# Module Generator Pre-Work


# Varnfell

# Notes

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

