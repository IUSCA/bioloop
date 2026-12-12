# OHIF build integration checks on macOS

The current branch provides the OHIF image build only. Bioloop's Raw Data page, DICOM ingestion, Orthanc, and NDPI integration are not connected yet. These checks do not test those flows.

Install Git and Node.js 18 or later, then from the repository root run:

```sh
node bioloop-imaging/OHIF/integration/test-source.cjs
```

The script fetches the exact OHIF revision specified in the Dockerfile into a temporary directory, checks and applies the three integration patches, and runs the integration tests against the patched source. It removes the temporary checkout when finished. It needs network access to GitHub; it does not modify your own OHIF checkout.

To test the actual image build, start Docker Desktop and run:

```sh
docker build -t bioloop-ohif-test bioloop-imaging/OHIF
```

A successful build validates the pinned source, patches, integration tests, and viewer compilation. It does not start Bioloop or demonstrate that image data can be viewed through the portal.
