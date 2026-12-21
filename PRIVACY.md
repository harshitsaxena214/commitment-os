# COMMITMENT OS privacy policy

COMMITMENT OS is a Forge app that runs entirely on Atlassian's infrastructure (Runs on Atlassian).
It has no external backend and sends no data outside Atlassian.

## What the app stores

In Forge SQL, inside your site's own app database:

- customers: name, ARR in US dollars, an account owner label (free text), optionally the owner's
  Atlassian account ID and a Confluence page ID and URL;
- commitments: what was promised, the promised date, the linked Jira epic and the computed status;
- a history of status and due-date changes;
- app settings (status thresholds, Teamwork Graph query keys, records of demo data it created).

Jira and Confluence content is read through Atlassian APIs when needed and is not copied
elsewhere. Rovo features use Atlassian Rovo under Atlassian's own terms.

## Where it lives and who can see it

Data stays in the Forge hosted storage of the site where the app is installed and follows that
site's data residency. Only that site's users can see it, according to their Jira permissions.

## Deleting data

**COMMITMENT OS settings → Reset demo data** deletes all customers, commitments and history.
Uninstalling the app removes its hosted storage according to Atlassian's Forge data retention.

## Contact

Questions: open an issue at https://github.com/harshitsaxena214/commitment-os/issues
