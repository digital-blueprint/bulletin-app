import {assert} from 'chai';
import {html, render} from 'lit';

import '../src/dbp-bulletin-view-job-offers';
import '../src/dbp-bulletin-career-profile.js';
import '../src/dbp-bulletin-browse-career-profiles.js';
import '../src/dbp-bulletin-job-offer-detail.js';
import {BulletinAppShell} from '../src/dbp-bulletin.js';
import JobOfferModule, {
    JobOfferFormElement,
    JOB_OFFER_ALLOWED_ACTIONS_WHEN_SUBMITTED,
    JOB_OFFER_GRANT_BASED_SUBMISSION_AUTHORIZATION,
    getJobApplicationDataFeedSchema,
    getLocalizedJobOfferList,
    getLocalizedJobOfferValue,
    hasJobApplicationCreateGrant,
    hasSubmissionCheckContextChanged,
    normalizeAreaOfInterestValues,
    normalizePartnerCompanyValue,
    toLocalIsoDate,
} from '../src/modules/jobOfferForm.js';
import {
    formatStudentStudies as formatCareerProfileStudies,
    getLocalizedStudentStudyLabel,
    CareerProfileEditFormElement,
    CAREER_PROFILE_AUDIENCES,
    getCareerProfileAudiences,
    getCareerProfileVisibilityLabel,
    isCareerProfileVisibleFor,
    mergeLocalizedStudentStudies,
} from '../src/modules/careerProfileForm.js';
import {WorkLocationsElement} from '../src/modules/workLocationsElement.js';
import HoursRangeElement, {
    formatHoursRange,
    isHoursRangeInRange,
    isHoursRangeValid,
    parseOptionalHours,
    sanitizeHoursValue,
} from '../src/modules/hoursRangeElement.js';
import {COMPANY_FIELDS, pickCompanyData} from '../src/modules/companyForm.js';
import {isValidHttpUrl, normalizeHttpUrl} from '../src/modules/urlUtils.js';
import {parseMonthlySalary} from '../src/modules/salaryUtils.js';
import {buildRandomCompany} from '../src/dbp-bulletin-generate-companies.js';
import '../src/dbp-bulletin-generate-jobs.js';
import '../src/dbp-bulletin-generate-career-profiles.js';
import {apiCreateForm} from '../vendor/formalize/src/manage-forms-api.js';
import {setFeatureFlag} from '@dbp-toolkit/common';
import {
    ADMIN_TOOLS_FEATURE_FLAG,
    CAREER_PROFILES_FEATURE_FLAG,
    FEATURE_FLAGS,
    initializeFeatureFlags,
} from '../src/featureFlags.js';

suite('bulletin feature flags', () => {
    let storedFlags;
    let element;

    suiteSetup(() => {
        if (!customElements.get('test-bulletin-app-shell')) {
            customElements.define('test-bulletin-app-shell', class extends BulletinAppShell {});
        }
    });

    setup(() => {
        const keys = [
            'dbp-feature-developer-mode',
            ...FEATURE_FLAGS.flatMap((flag) => [
                `dbp-feature-${flag}`,
                `dbp-feature-default-${flag}`,
            ]),
        ];
        storedFlags = new Map(keys.map((key) => [key, localStorage.getItem(key)]));
        for (const key of keys) localStorage.removeItem(key);

        element = document.createElement('test-bulletin-app-shell');
        element.routes = [
            'career-profile',
            'browse-career-profiles',
            'import-companies',
            'generate-companies',
            'generate-jobs',
            'generate-career-profiles',
            'view-job-offers',
            'manage-fields',
        ];
        element.metadata = {
            'career-profile': {
                visible: true,
                feature_flag: CAREER_PROFILES_FEATURE_FLAG,
                required_roles: ['profile-manager'],
            },
            'browse-career-profiles': {
                visible: true,
                feature_flag: CAREER_PROFILES_FEATURE_FLAG,
                required_any_roles: ['profile-reader', 'job-manager'],
            },
            'import-companies': {
                visible: true,
                feature_flag: ADMIN_TOOLS_FEATURE_FLAG,
                required_roles: ['admin'],
            },
            'generate-companies': {visible: false, required_roles: ['admin']},
            'generate-jobs': {visible: false, required_roles: ['admin']},
            'generate-career-profiles': {visible: false, required_roles: ['admin']},
            'view-job-offers': {visible: true},
            'manage-fields': {visible: true},
        };
        element._roles = ['profile-manager', 'job-manager', 'admin'];
    });

    teardown(() => {
        for (const [key, value] of storedFlags) {
            if (value === null) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
        }
    });

    const visibleNames = (element) => element.visibleRoutes.map((route) => route.name);

    test('should enable career profiles independently of company import', () => {
        const originalRoutes = element.routes;
        element._updateVisibleRoutes();
        assert.deepEqual(visibleNames(element), ['view-job-offers', 'manage-fields']);

        setFeatureFlag(CAREER_PROFILES_FEATURE_FLAG, true);
        element._updateVisibleRoutes();
        assert.deepEqual(visibleNames(element), [
            'career-profile',
            'browse-career-profiles',
            'view-job-offers',
            'manage-fields',
        ]);
        assert.strictEqual(element.routes, originalRoutes);
        assert.isTrue(element.metadata['career-profile'].visible);
    });

    test('should enable only company import with the admin-tools flag', () => {
        setFeatureFlag(ADMIN_TOOLS_FEATURE_FLAG, true);
        element._updateVisibleRoutes();
        assert.deepEqual(visibleNames(element), [
            'import-companies',
            'view-job-offers',
            'manage-fields',
        ]);
    });

    test('should show generators in developer mode without bypassing app feature flags', () => {
        setFeatureFlag('developer-mode', true);
        element._updateVisibleRoutes();
        assert.deepEqual(visibleNames(element), [
            'generate-companies',
            'generate-jobs',
            'generate-career-profiles',
            'view-job-offers',
            'manage-fields',
        ]);

        setFeatureFlag(ADMIN_TOOLS_FEATURE_FLAG, true);
        setFeatureFlag(CAREER_PROFILES_FEATURE_FLAG, true);
        element._updateVisibleRoutes();
        assert.deepEqual(visibleNames(element), element.routes);
    });

    test('should preserve all-role and any-role restrictions even in developer mode', () => {
        setFeatureFlag('developer-mode', true);
        setFeatureFlag(ADMIN_TOOLS_FEATURE_FLAG, true);
        setFeatureFlag(CAREER_PROFILES_FEATURE_FLAG, true);
        element._roles = [];
        element._updateVisibleRoutes();
        assert.deepEqual(visibleNames(element), ['view-job-offers', 'manage-fields']);

        element._roles = ['profile-reader'];
        element._updateVisibleRoutes();
        assert.deepEqual(visibleNames(element), [
            'browse-career-profiles',
            'view-job-offers',
            'manage-fields',
        ]);
    });

    test('should update visibility immediately when a feature checkbox changes', () => {
        const input = document.createElement('input');
        input.dataset.key = ADMIN_TOOLS_FEATURE_FLAG;
        element.appendChild(input);

        setFeatureFlag(ADMIN_TOOLS_FEATURE_FLAG, true);
        input.dispatchEvent(new Event('change', {bubbles: true, composed: true}));
        assert.include(visibleNames(element), 'import-companies');

        setFeatureFlag(ADMIN_TOOLS_FEATURE_FLAG, false);
        input.dispatchEvent(new Event('change', {bubbles: true, composed: true}));
        assert.notInclude(visibleNames(element), 'import-companies');

        input.dataset.key = 'developer-mode';
        setFeatureFlag('developer-mode', true);
        input.dispatchEvent(new Event('change', {bubbles: true, composed: true}));
        assert.include(visibleNames(element), 'generate-jobs');
        assert.notInclude(visibleNames(element), 'import-companies');
    });

    test('should initialize enabled deployment defaults', () => {
        initializeFeatureFlags(FEATURE_FLAGS);
        for (const flag of FEATURE_FLAGS) {
            assert.equal(localStorage.getItem(`dbp-feature-${flag}`), 'true');
            assert.equal(localStorage.getItem(`dbp-feature-default-${flag}`), 'true');
        }
    });

    test('should preserve manually enabled flags when defaults change', () => {
        setFeatureFlag(ADMIN_TOOLS_FEATURE_FLAG, true);
        initializeFeatureFlags([]);
        assert.equal(localStorage.getItem('dbp-feature-admin-tools'), 'true');
        assert.equal(localStorage.getItem('dbp-feature-default-admin-tools'), 'false');

        initializeFeatureFlags(FEATURE_FLAGS);
        initializeFeatureFlags([]);
        assert.equal(localStorage.getItem('dbp-feature-admin-tools'), 'true');
    });

    test('should preserve a manually disabled flag while its default is unchanged', () => {
        initializeFeatureFlags(FEATURE_FLAGS);
        setFeatureFlag(ADMIN_TOOLS_FEATURE_FLAG, false);
        initializeFeatureFlags(FEATURE_FLAGS);
        assert.isNull(localStorage.getItem('dbp-feature-admin-tools'));
    });

    test('should enable a flag when its deployment default changes to enabled', () => {
        initializeFeatureFlags([]);
        initializeFeatureFlags([ADMIN_TOOLS_FEATURE_FLAG]);
        assert.equal(localStorage.getItem('dbp-feature-admin-tools'), 'true');
        assert.isNull(localStorage.getItem('dbp-feature-career-profiles'));
    });
});

suite('dbp-bulletin-view-job-offers basics', () => {
    let node;

    suiteSetup(async () => {
        node = document.createElement('dbp-bulletin-view-job-offers');
        document.body.appendChild(node);
        await node.updateComplete;
    });

    suiteTeardown(() => {
        node.remove();
    });

    test('should render', () => {
        assert(!!node.shadowRoot);
    });

    test('should keep stacked filter labels plain and add colons to inline job card labels', () => {
        assert.notMatch(node._i18n.t('view-job-offers.dream-job-label'), /:$/);

        const card = document.createElement('div');
        render(node._renderJobMetaItem('Published at', 'Today'), card);
        assert.equal(card.querySelector('.job-card-label').textContent, 'Published at:');
    });

    test('should always show external jobs and the career starter preset', async () => {
        const element = document.createElement('dbp-bulletin-view-job-offers');
        element._i18n = {t: (key) => key, changeLanguage: () => {}};
        element.isAuthPending = () => false;
        element.isLoggedIn = () => true;
        element._jobOffers = [
            {
                identifier: 'internal-job',
                title: 'Internal job',
                jobOfferType: 'internal',
                areasOfInterest: [],
                description: '',
            },
            {
                identifier: 'external-job',
                title: 'External job',
                jobOfferType: 'external',
                areasOfInterest: [],
                description: '',
            },
        ];
        document.body.appendChild(element);
        await element.updateComplete;

        assert.sameMembers(
            element.getFilteredJobs().map((job) => job.identifier),
            ['internal-job', 'external-job'],
        );
        assert.isNotNull(element.shadowRoot.querySelector('option[value="career-entry"]'));
        assert.isNotNull(element.shadowRoot.querySelector('.filter-checkbox-input'));

        element.filterUniversityJobsOnly = true;
        await element.updateComplete;
        assert.deepEqual(
            element.getFilteredJobs().map((job) => job.identifier),
            ['internal-job'],
        );

        element.remove();
    });

    test('should sort equal deadlines by publication date', () => {
        node._i18n = {t: (key) => key};
        node._jobOffers = [
            {
                identifier: 'older-published',
                title: 'Older publication',
                jobCategory: 'student-job',
                areasOfInterest: ['it'],
                description: '',
                deadline: '2030-01-01',
                publishedAt: '2026-01-15',
            },
            {
                identifier: 'newer-published',
                title: 'Newer publication',
                jobCategory: 'student-job',
                areasOfInterest: ['it'],
                description: '',
                deadline: '2030-01-01',
                publishedAt: '2026-03-15',
            },
        ];

        node.sortOrder = 'date-asc';
        assert.deepEqual(
            node.getFilteredJobs().map((job) => job.identifier),
            ['older-published', 'newer-published'],
        );

        node.sortOrder = 'date-desc';
        assert.deepEqual(
            node.getFilteredJobs().map((job) => job.identifier),
            ['newer-published', 'older-published'],
        );
    });

    test('should match any selected area filter against multi-select values', () => {
        node._i18n = {t: (key) => key};
        node._jobOffers = [
            {
                identifier: 'matching-job',
                title: 'Matching publication',
                jobCategory: 'student-job',
                areasOfInterest: ['it', 'management'],
                description: '',
                deadline: '2030-01-01',
                publishedAt: '2026-01-15',
            },
            {
                identifier: 'other-job',
                title: 'Other publication',
                jobCategory: 'student-job',
                areasOfInterest: ['research'],
                description: '',
                deadline: '2030-01-01',
                publishedAt: '2026-03-15',
            },
        ];

        node.filterAreasOfInterest = ['management', 'research'];

        assert.deepEqual(
            node.getFilteredJobs().map((job) => job.identifier),
            ['other-job', 'matching-job'],
        );
    });

    test('should search all full-text job fields', () => {
        node.clearFilters();
        node.universityShortName = 'Example University';
        node._i18n = {
            t: (key) =>
                ({
                    'manage-job-offers.job-category-internship': 'Unique Internship Category',
                    'manage-job-offers.area-of-interest-engineering': 'Engineering',
                })[key] ?? key,
            changeLanguage: () => {},
        };
        node.lang = 'de';
        node._jobOffers = [
            {
                identifier: 'external-job',
                title: 'Unique Position Title',
                jobOfferType: 'external',
                companyName: 'Unique Company',
                description: 'Unique Job Description',
                jobCategory: 'internship',
                organizationalUnit: 'Unique Organizational Unit',
                requirements: ['First requirement', 'Unique Admission Requirement'],
                requiredQualification: ['Unique Required Qualification'],
                responsibilities: ['Unique Responsibility'],
                weOffer: ['Unique Employee Benefit'],
                workLocations: [{country: 'AT', region: 'styria', city: 'leoben'}],
                areasOfInterest: [],
                publishedAt: '2026-01-02',
            },
            {
                identifier: 'internal-job',
                title: 'Internal Position',
                jobOfferType: 'internal',
                description: '',
                workLocations: [{country: 'AT', region: 'vienna', city: 'vienna-city'}],
                areasOfInterest: ['engineering'],
                publishedAt: '2026-01-01',
            },
        ];

        const searches = [
            ['position title', 'external-job'],
            ['company', 'external-job'],
            ['job description', 'external-job'],
            ['internship category', 'external-job'],
            ['organizational unit', 'external-job'],
            ['admission requirement', 'external-job'],
            ['required qualification', 'external-job'],
            ['responsibility', 'external-job'],
            ['employee benefit', 'external-job'],
            ['leoben', 'external-job'],
            ['example university', 'internal-job'],
        ];

        for (const [query, expectedIdentifier] of searches) {
            node.searchQuery = query;
            assert.deepEqual(
                node.getFilteredJobs().map((job) => job.identifier),
                [expectedIdentifier],
                `Expected "${query}" to match ${expectedIdentifier}`,
            );
        }

        node.searchQuery = 'Example University engineering Wien';
        assert.deepEqual(
            node.getFilteredJobs().map((job) => job.identifier),
            ['internal-job'],
        );

        node.searchQuery = 'Example University engineering Wien missing';
        assert.lengthOf(node.getFilteredJobs(), 0);

        node.searchQuery = '  UNIQUE REQUIRED QUALIFICATION  ';
        assert.deepEqual(
            node.getFilteredJobs().map((job) => job.identifier),
            ['external-job'],
        );
        node.clearFilters();
    });

    test('should match partial words with tokenized AND semantics', () => {
        node.clearFilters();
        node._i18n = {
            t: (key) =>
                ({
                    'manage-job-offers.job-category-internship': 'Internship Category',
                })[key] ?? key,
            changeLanguage: () => {},
        };
        node.lang = 'de';
        node._jobOffers = [
            {
                identifier: 'project-job',
                title: 'Projektmanager Position',
                jobOfferType: 'external',
                companyName: 'TU Example',
                description: 'Based in Graz',
                jobCategory: 'internship',
                workLocations: [{country: 'AT', region: 'styria', city: 'leoben'}],
                areasOfInterest: [],
                publishedAt: '2026-01-01',
            },
        ];

        for (const query of [
            'projekt',
            'projekt ',
            'projekt*',
            'PROJEKT',
            'categ',
            'leob',
            'positio',
        ]) {
            node.searchQuery = query;
            assert.lengthOf(node.getFilteredJobs(), 1, `Expected "${query}" to match`);
        }

        node.searchQuery = 'Example projekt';
        assert.lengthOf(node.getFilteredJobs(), 1);

        node.searchQuery = 'Example projekt missing';
        assert.lengthOf(node.getFilteredJobs(), 0);
        node.clearFilters();
    });

    test('should search fields in the current language with primary-language fallback', () => {
        node.clearFilters();
        node._i18n = {t: (key) => key, changeLanguage: () => {}};
        node.lang = 'en';
        node._jobOffers = [
            {
                identifier: 'localized-job',
                title: 'Primary Position',
                titleEn: 'English Position',
                jobOfferType: 'internal',
                description: 'Primary Description',
                descriptionEn: 'English Description',
                organizationalUnit: 'Fallback Organizational Unit',
                organizationalUnitEn: '',
                requirements: ['Primary Requirement'],
                requirementsEn: ['English Requirement'],
                requiredQualification: ['Fallback Qualification'],
                requiredQualificationEn: [],
                responsibilities: [],
                weOffer: [],
                areasOfInterest: [],
                publishedAt: '2026-01-01',
            },
        ];

        for (const query of [
            'english position',
            'english description',
            'english requirement',
            'fallback organizational unit',
            'fallback qualification',
        ]) {
            node.searchQuery = query;
            assert.lengthOf(node.getFilteredJobs(), 1, `Expected "${query}" to match`);
        }

        for (const query of ['primary position', 'primary description', 'primary requirement']) {
            node.searchQuery = query;
            assert.lengthOf(node.getFilteredJobs(), 0, `Expected "${query}" not to match`);
        }

        node.lang = 'de';
        node.clearFilters();
    });

    test('should combine full-text search with the selected work location', () => {
        node.clearFilters();
        node._i18n = {t: (key) => key, changeLanguage: () => {}};
        node.lang = 'de';
        node._jobOffers = [
            {
                identifier: 'vienna-job',
                title: 'Vienna Position',
                description: 'Collaboration with the Graz office',
                workLocations: [{country: 'AT', region: 'wien', city: 'wien'}],
                areasOfInterest: [],
                publishedAt: '2026-01-02',
            },
            {
                identifier: 'graz-job',
                title: 'Graz Position',
                description: 'Based in Graz',
                workLocations: [{country: 'AT', region: 'styria', city: 'graz'}],
                areasOfInterest: [],
                publishedAt: '2026-01-01',
            },
        ];
        node.filterWorkLocation = 'AT|wien|wien';
        node.searchQuery = 'graz';

        assert.deepEqual(
            node.getFilteredJobs().map((job) => job.identifier),
            ['vienna-job'],
        );
        node.clearFilters();
    });

    test('should only filter remote jobs when a work location is selected', () => {
        node._i18n = {t: (key) => key};
        node.clearFilters();
        node._jobOffers = [
            {
                identifier: 'on-site-job',
                title: 'On-site job',
                areasOfInterest: [],
                description: '',
                remote: false,
                workLocations: [{country: 'AT', region: 'styria', city: 'graz'}],
                publishedAt: '2026-01-01',
            },
            {
                identifier: 'remote-job',
                title: 'Remote job',
                areasOfInterest: [],
                description: '',
                remote: true,
                workLocations: [{country: 'AT', region: 'styria', city: 'graz'}],
                publishedAt: '2026-01-02',
            },
        ];

        node.filterIncludeRemote = false;
        assert.deepEqual(
            node.getFilteredJobs().map((job) => job.identifier),
            ['remote-job', 'on-site-job'],
        );

        node.filterIncludeRemote = true;
        assert.deepEqual(
            node.getFilteredJobs().map((job) => job.identifier),
            ['remote-job'],
        );

        node.filterWorkLocation = 'AT|styria|graz';
        node.filterIncludeRemote = false;
        assert.deepEqual(
            node.getFilteredJobs().map((job) => job.identifier),
            ['on-site-job'],
        );

        node.filterIncludeRemote = true;
        assert.deepEqual(
            node.getFilteredJobs().map((job) => job.identifier),
            ['remote-job', 'on-site-job'],
        );
        node.clearFilters();
    });

    test('should preserve selected filters when a search has no results', () => {
        node._i18n = {t: (key) => key};
        node._jobOffers = [
            {
                identifier: 'selected-filter-job',
                title: 'Matching publication',
                areasOfInterest: ['management'],
                workLocations: [{country: 'AT', region: 'styria', city: 'graz'}],
                description: '',
                publishedAt: '2026-01-15',
            },
        ];
        node.filterAreasOfInterest = ['management'];
        node.filterWorkLocation = 'AT|styria|graz';

        node.onSearchInput({target: {value: 'no matching job'}});

        assert.deepEqual(node.filterAreasOfInterest, ['management']);
        assert.equal(node.filterWorkLocation, 'AT|styria|graz');
        assert.deepEqual(node.getAvailableAreasOfInterest({includeSelected: true}), ['management']);
        assert.deepInclude(node.getAvailableWorkLocations({includeSelected: true}), {
            country: 'AT',
            region: 'styria',
            city: 'graz',
        });
    });

    test('should update area-of-interest options to match the filtered jobs', async () => {
        node.clearFilters();
        node._i18n = {t: (key) => key, changeLanguage: () => {}};
        node.isAuthPending = () => false;
        node.isLoggedIn = () => true;
        node._filtersOpen = true;
        node._jobOffers = [
            {
                identifier: 'graz-job',
                title: 'Graz job',
                areasOfInterest: ['it'],
                workLocations: [{country: 'AT', region: 'styria', city: 'graz'}],
                description: '',
                publishedAt: '2026-01-01',
            },
            {
                identifier: 'vienna-job',
                title: 'Vienna job',
                areasOfInterest: ['management'],
                workLocations: [{country: 'AT', region: 'vienna', city: 'vienna-city'}],
                description: '',
                publishedAt: '2026-01-02',
            },
        ];
        await node.updateComplete;

        const areaOfInterestSelect = node.shadowRoot.querySelector(
            'dbp-enum-element[name="filter-area-of-interest"]',
        );
        await areaOfInterestSelect.updateComplete;
        assert.deepEqual(Object.keys(areaOfInterestSelect.items).sort(), ['it', 'management']);

        node.onWorkLocationChange({detail: {value: 'AT|styria|graz'}});
        await node.updateComplete;
        const filteredAreaOfInterestSelect = node.shadowRoot.querySelector(
            'dbp-enum-element[name="filter-area-of-interest"]',
        );
        await filteredAreaOfInterestSelect.updateComplete;

        assert.deepEqual(Object.keys(filteredAreaOfInterestSelect.items), ['it']);
        assert.deepEqual(
            [...filteredAreaOfInterestSelect.shadowRoot.querySelectorAll('option')].map(
                (option) => option.value,
            ),
            ['it'],
        );
        node.clearFilters();
    });

    test('should not show the search query as an active filter marker', () => {
        node.clearFilters();
        node.searchQuery = 'matching job';

        assert.deepEqual(
            node._getActiveFilterMarkers((key) => key),
            [],
        );
        node.clearFilters();
    });

    test('should keep filters collapsed and show markers after selecting a dream job', async () => {
        const element = document.createElement('dbp-bulletin-view-job-offers');
        element._i18n = {t: (key) => key, changeLanguage: () => {}};
        element.isAuthPending = () => false;
        element.isLoggedIn = () => true;

        element.onDreamJobChange({target: {value: 'study-accompanying'}});
        document.body.appendChild(element);
        await element.updateComplete;

        assert.isFalse(element._filtersOpen);
        assert.isNull(element.shadowRoot.querySelector('.filters-row'));
        // Work location, weekly hours and university jobs only markers
        assert.isTrue(element.filterUniversityJobsOnly);
        assert.lengthOf(element.shadowRoot.querySelectorAll('.ais-CurrentRefinements-category'), 3);

        element.toggleFilters();
        await element.updateComplete;

        const areaOfInterestField = element.shadowRoot.querySelector('.area-of-interest-field');
        const hoursInput = element.shadowRoot
            .querySelector('dbp-hours-range-element')
            .shadowRoot.querySelector('.input');
        assert.isNotNull(areaOfInterestField);
        assert.equal(getComputedStyle(areaOfInterestField).gridColumnStart, '1');
        assert.equal(getComputedStyle(areaOfInterestField).gridColumnEnd, '-1');
        assert.equal(getComputedStyle(hoursInput).maxWidth, '150px');
        element.remove();
    });

    test('should open a deep-linked job after loading job offers', async () => {
        const element = document.createElement('dbp-bulletin-view-job-offers');
        const originalFetch = globalThis.fetch;
        let openedJob = null;

        element._i18n = {t: (key) => key};
        element.auth = {token: 'token'};
        element.entryPointUrl = 'https://example.invalid';
        element.routingUrl = 'job/deep-job';
        element.openJobDialog = (job) => {
            openedJob = job;
        };
        globalThis.fetch = async () => ({
            ok: true,
            json: async () => ({
                'hydra:member': [
                    {
                        identifier: 'deep-job',
                        name: 'Deep linked job',
                        grantedFormActions: ['create_submissions'],
                        grantedSubmissionCollectionActions: ['read'],
                        additionalData: {
                            deadline: '2030-01-01',
                            areasOfInterest: ['it'],
                            generatedByJobGenerator: true,
                        },
                    },
                ],
            }),
        });

        try {
            await element._fetchJobOffers();
        } finally {
            globalThis.fetch = originalFetch;
        }

        assert.equal(openedJob?.identifier, 'deep-job');
        assert.isTrue(openedJob?.generatedByJobGenerator);
        assert.deepEqual(openedJob?.grantedFormActions, ['create_submissions']);
        assert.deepEqual(openedJob?.grantedSubmissionCollectionActions, ['read']);
    });

    test('should only load job offers within their publication window', async () => {
        const element = document.createElement('dbp-bulletin-view-job-offers');
        const originalFetch = globalThis.fetch;
        const toLocalIsoDate = (date) =>
            [date.getFullYear(), date.getMonth() + 1, date.getDate()]
                .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0'))
                .join('-');
        const today = new Date();
        const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
        const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);

        element.auth = {token: 'token'};
        element.entryPointUrl = 'https://example.invalid';
        globalThis.fetch = async () => ({
            ok: true,
            json: async () => ({
                'hydra:member': [
                    {
                        identifier: 'active-job',
                        publishedAt: toLocalIsoDate(yesterday),
                        additionalData: {deadline: toLocalIsoDate(tomorrow)},
                    },
                    {
                        identifier: 'starts-today',
                        publishedAt: toLocalIsoDate(today),
                        additionalData: {deadline: toLocalIsoDate(today)},
                    },
                    {
                        identifier: 'future-job',
                        publishedAt: toLocalIsoDate(tomorrow),
                        additionalData: {deadline: toLocalIsoDate(tomorrow)},
                    },
                    {
                        identifier: 'expired-job',
                        publishedAt: toLocalIsoDate(yesterday),
                        additionalData: {deadline: toLocalIsoDate(yesterday)},
                    },
                    {identifier: 'undated-job'},
                ],
            }),
        });

        try {
            await element._fetchJobOffers();
        } finally {
            globalThis.fetch = originalFetch;
        }

        assert.deepEqual(
            element._jobOffers.map((job) => job.identifier),
            ['active-job', 'starts-today', 'undated-job'],
        );
    });

    test('should load another batch of job offers when requested', async () => {
        const element = document.createElement('dbp-bulletin-view-job-offers');
        element._i18n = {t: (key) => key, changeLanguage: () => {}};
        element.isAuthPending = () => false;
        element.isLoggedIn = () => true;
        element._jobOffers = Array.from({length: 13}, (_, index) => ({
            identifier: `job-${index}`,
            title: `Job ${index}`,
            jobOfferType: 'external',
            isFromPartnerCompany: true,
            areasOfInterest: [],
            description: '',
            publishedAt: `2026-01-${String(index + 1).padStart(2, '0')}`,
        }));
        document.body.appendChild(element);
        await element.updateComplete;

        assert.lengthOf(element.shadowRoot.querySelectorAll('.job-card'), 12);
        assert.lengthOf(element.shadowRoot.querySelectorAll('.partner-company-marker'), 12);
        const loadMoreButton = element.shadowRoot.querySelector('.load-more-button');
        assert.isNotNull(loadMoreButton);

        loadMoreButton.click();
        await element.updateComplete;

        assert.lengthOf(element.shadowRoot.querySelectorAll('.job-card'), 13);
        assert.isNull(element.shadowRoot.querySelector('.load-more-button'));
        element.remove();
    });

    test('should mark and link premium companies in job cards', async () => {
        const element = document.createElement('dbp-bulletin-view-job-offers');
        element._i18n = {t: (key) => key, changeLanguage: () => {}};
        element.isAuthPending = () => false;
        element.isLoggedIn = () => true;
        element._jobOffers = [
            {
                identifier: 'premium-job',
                title: 'Premium job',
                jobOfferType: 'external',
                companyName: 'Premium Company',
                companyData: {url: 'https://company.example/profile'},
                isFromPartnerCompany: true,
                areasOfInterest: [],
                description: '',
                publishedAt: '2026-02-01',
            },
            {
                identifier: 'regular-job',
                title: 'Regular job',
                jobOfferType: 'external',
                companyName: 'Regular Company',
                companyData: {url: 'https://regular.example/profile'},
                isFromPartnerCompany: false,
                areasOfInterest: [],
                description: '',
                publishedAt: '2026-01-01',
            },
        ];
        document.body.appendChild(element);
        await element.updateComplete;

        const cards = [...element.shadowRoot.querySelectorAll('.job-card')];
        const premiumCard = cards.find((card) => card.textContent.includes('Premium job'));
        const regularCard = cards.find((card) => card.textContent.includes('Regular job'));
        const companyLink = premiumCard.querySelector('.partner-company-link');

        assert.isNotNull(
            premiumCard.querySelector('.partner-company-marker dbp-icon[name="star"]'),
        );
        assert.equal(companyLink.textContent.trim(), 'Premium Company');
        assert.equal(companyLink.href, 'https://company.example/profile');
        assert.equal(companyLink.target, '_blank');
        assert.isNull(regularCard.querySelector('.partner-company-marker'));
        assert.isNull(regularCard.querySelector('.partner-company-link'));
        assert.include(regularCard.textContent, 'Regular Company');

        element.remove();
    });

    test('should mark generated job offers in job cards', async () => {
        const element = document.createElement('dbp-bulletin-view-job-offers');
        element._i18n = {t: (key) => key, changeLanguage: () => {}};
        element.isAuthPending = () => false;
        element.isLoggedIn = () => true;
        element._jobOffers = [
            {
                identifier: 'generated-job',
                title: 'Generated job',
                generatedByJobGenerator: true,
                areasOfInterest: [],
                description: '',
                publishedAt: '2026-01-01',
            },
            {
                identifier: 'regular-job',
                title: 'Regular job',
                areasOfInterest: [],
                description: '',
                publishedAt: '2026-01-02',
            },
        ];
        document.body.appendChild(element);
        await element.updateComplete;

        const cards = [...element.shadowRoot.querySelectorAll('.job-card')];
        const generatedCard = cards.find((card) => card.textContent.includes('Generated job'));
        const regularCard = cards.find((card) => card.textContent.includes('Regular job'));

        assert.equal(
            generatedCard.querySelector('.generated-job-marker').textContent.trim(),
            'view-job-offers.generated-job',
        );
        assert.isNull(regularCard.querySelector('.generated-job-marker'));

        element.remove();
    });

    test('should show total and filtered job counts', async () => {
        const element = document.createElement('dbp-bulletin-view-job-offers');
        element._i18n = {
            t: (key, options) =>
                key === 'view-job-offers.position-count'
                    ? `(${options.total} total, ${options.filtered} filtered)`
                    : key,
            changeLanguage: () => {},
        };
        element.isAuthPending = () => false;
        element.isLoggedIn = () => true;
        element._jobOffers = [
            {
                identifier: 'matching-job',
                title: 'Matching job',
                areasOfInterest: [],
                description: '',
                publishedAt: '2026-01-01',
            },
            {
                identifier: 'other-job',
                title: 'Other job',
                areasOfInterest: [],
                description: '',
                publishedAt: '2026-01-02',
            },
        ];
        element.searchQuery = 'matching';
        document.body.appendChild(element);
        await element.updateComplete;

        assert.include(
            element.shadowRoot.querySelector('.section-header h2').textContent,
            '(2 total, 1 filtered)',
        );
        element.remove();
    });
});

suite('dbp-bulletin-job-offer-detail basics', () => {
    test('should add colons only to inline job labels, not stacked company labels', () => {
        const element = document.createElement('dbp-bulletin-job-offer-detail');
        const content = document.createElement('div');
        render(
            html`
                ${element._renderJobMetaItem('Published at', 'Today')}
                ${element._renderCompanyMetaItem('Industry', 'Software')}
                ${element._renderCompanyWideItem(
                    'Description',
                    html`
                        <p>Company</p>
                    `,
                )}
            `,
            content,
        );

        assert.deepEqual(
            [...content.querySelectorAll('.meta-item-label, dt')].map((label) =>
                label.textContent.trim(),
            ),
            ['Published at:', 'Industry', 'Description'],
        );
    });

    test('should show the end of publication as application deadline', async () => {
        const element = document.createElement('dbp-bulletin-job-offer-detail');
        element.preview = true;
        element.job = {
            identifier: 'job-1',
            title: 'Internal job',
            description: 'Job description',
            requirements: ['Experience'],
            jobOfferType: 'internal',
            areasOfInterest: [],
            publishedAt: '2026-01-01',
            deadline: '2026-12-31',
            applicationDeadline: '2026-11-15',
        };
        document.body.appendChild(element);
        await element.updateComplete;

        const getDeadlineText = () =>
            [...element.shadowRoot.querySelectorAll('.meta-item')].find((item) =>
                item
                    .querySelector('.meta-item-label')
                    ?.textContent.includes(element._i18n.t('job-offer-detail.deadline')),
            )?.textContent;
        // The optional application deadline isn't shown, applicants see the end of publication
        assert.include(getDeadlineText(), element.formatDate('2026-12-31'));
        assert.notInclude(getDeadlineText(), element.formatDate('2026-11-15'));
        assert.equal(
            element.shadowRoot
                .querySelector('.additional-item .meta-item-label')
                .textContent.trim(),
            element._i18n.t('job-offer-detail.requirements'),
        );
        element.remove();
    });

    test('should hide public actions in management preview mode', async () => {
        const element = document.createElement('dbp-bulletin-job-offer-detail');
        element.preview = true;
        element.auth = {_roles: ['ROLE_BULLETIN_JOB_OFFER_USER']};
        element.job = {
            identifier: 'job-1',
            title: 'Internal job',
            description: 'Job description',
            jobOfferType: 'internal',
            areasOfInterest: [],
            publishedAt: '2026-01-01',
            deadline: '2026-12-31',
            grantedFormActions: ['create_submissions'],
        };
        document.body.appendChild(element);
        await element.updateComplete;

        assert.isTrue(element.shadowRoot.querySelector('.meta-actions').hidden);
        assert.isNull(element.shadowRoot.querySelector('.apply-anchor-btn'));
        assert.isNull(element.shadowRoot.querySelector('dbp-bulletin-job-offer-form'));
        element.remove();
    });

    test('should require the user role and an application grant for internal jobs', () => {
        const element = document.createElement('dbp-bulletin-job-offer-detail');
        element.job = {jobOfferType: 'internal'};

        element.auth = {_roles: ['ROLE_BULLETIN_JOB_OFFER_MANAGER']};
        assert.isFalse(element._canApply());

        element.job = {
            jobOfferType: 'internal',
            grantedFormActions: ['manage'],
            grantedSubmissionCollectionActions: ['manage'],
        };
        assert.isFalse(element._canApply());

        element.auth = {_roles: ['ROLE_BULLETIN_JOB_OFFER_USER']};
        element.job = {jobOfferType: 'internal'};
        assert.isFalse(element._canApply());

        element.job = {
            jobOfferType: 'internal',
            grantedSubmissionCollectionActions: ['create_submissions'],
        };
        assert.isTrue(element._canApply());

        element.job = {
            jobOfferType: 'internal',
            grantedFormActions: ['create_submissions'],
        };
        assert.isTrue(element._canApply());

        element.job = {
            jobOfferType: 'internal',
            grantedFormActions: ['manage'],
            grantedSubmissionCollectionActions: ['manage'],
        };
        assert.isTrue(element._canApply());

        element.auth = {
            _roles: ['ROLE_BULLETIN_JOB_OFFER_USER', 'ROLE_BULLETIN_JOB_OFFER_MANAGER'],
        };
        assert.isTrue(element._canApply());

        element.auth = {_roles: ['ROLE_BULLETIN_JOB_OFFER_MANAGER']};
        assert.isFalse(element._canApply());

        element.auth = {_roles: []};
        element.job = {
            jobOfferType: 'internal',
            grantedFormActions: ['create_submissions'],
        };
        assert.isFalse(element._canApply());
    });

    test('should keep external application links role-based', () => {
        const element = document.createElement('dbp-bulletin-job-offer-detail');
        element.job = {jobOfferType: 'external'};

        element.auth = {_roles: ['ROLE_BULLETIN_JOB_OFFER_MANAGER']};
        assert.isFalse(element._canApply());

        element.auth = {_roles: ['ROLE_BULLETIN_JOB_OFFER_USER']};
        assert.isTrue(element._canApply());
    });

    test('should only render the internal application UI with an application grant', async () => {
        const element = document.createElement('dbp-bulletin-job-offer-detail');
        const job = {
            identifier: 'job-1',
            title: 'Internal job',
            description: 'Job description',
            jobOfferType: 'internal',
            areasOfInterest: [],
            publishedAt: '2026-01-01',
            deadline: '2026-12-31',
        };
        element.auth = {_roles: ['ROLE_BULLETIN_JOB_OFFER_USER']};
        element.job = job;
        document.body.appendChild(element);
        await element.updateComplete;

        assert.isNull(element.shadowRoot.querySelector('dbp-bulletin-job-offer-form'));
        assert.isNull(element.shadowRoot.querySelector('.apply-anchor-btn'));

        element.job = {...job, grantedFormActions: ['create_submissions']};
        await element.updateComplete;

        assert.isNotNull(element.shadowRoot.querySelector('dbp-bulletin-job-offer-form'));
        assert.isNotNull(element.shadowRoot.querySelector('.apply-anchor-btn'));

        element.job = {...job, grantedSubmissionCollectionActions: ['manage']};
        await element.updateComplete;

        assert.isNotNull(element.shadowRoot.querySelector('dbp-bulletin-job-offer-form'));
        assert.isNotNull(element.shadowRoot.querySelector('.apply-anchor-btn'));
        element.remove();
    });

    test('should recognize current and legacy create or manage grants', () => {
        assert.isTrue(hasJobApplicationCreateGrant({grantedFormActions: ['create_submissions']}));
        assert.isTrue(
            hasJobApplicationCreateGrant({
                grantedSubmissionCollectionActions: ['create_submissions'],
            }),
        );
        assert.isTrue(hasJobApplicationCreateGrant({grantedFormActions: ['manage']}));
        assert.isTrue(
            hasJobApplicationCreateGrant({grantedSubmissionCollectionActions: ['manage']}),
        );
        assert.isFalse(hasJobApplicationCreateGrant(null));
    });

    test('should show remote status in the job description', async () => {
        const element = document.createElement('dbp-bulletin-job-offer-detail');
        element.job = {
            title: 'Remote job',
            description: 'Job description',
            remote: true,
            areasOfInterest: [],
            publishedAt: '2026-01-01',
            deadline: '2026-12-31',
        };
        document.body.appendChild(element);
        try {
            await element.updateComplete;

            const metaText = element.shadowRoot.querySelector('.meta-list').textContent;
            assert.include(metaText, element._i18n.t('job-offer-detail.remote'));
            assert.include(metaText, element._i18n.t('job-offer-detail.yes'));
        } finally {
            element.remove();
        }
    });

    test('should mark generated job offers in the detail view', async () => {
        const element = document.createElement('dbp-bulletin-job-offer-detail');
        element.job = {
            title: 'Generated job',
            description: 'Job description',
            generatedByJobGenerator: true,
            areasOfInterest: [],
            publishedAt: '2026-01-01',
            deadline: '2026-12-31',
        };
        document.body.appendChild(element);
        await element.updateComplete;

        assert.equal(
            element.shadowRoot.querySelector('.generated-job-marker').textContent.trim(),
            element._i18n.t('view-job-offers.generated-job'),
        );

        element.remove();
    });

    test('should show company sectors and employee information', async () => {
        const element = document.createElement('dbp-bulletin-job-offer-detail');
        element.job = {
            title: 'External job',
            description: 'Job description',
            jobOfferType: 'external',
            companyName: 'Example Ltd',
            companyData: {
                name: 'Example Ltd',
                branchen: ['19', '20'],
                mitarbeiter_national: '2750',
                mitarbeiter_gesamt: '6200',
            },
            areasOfInterest: [],
            publishedAt: '2026-01-01',
            deadline: '2026-12-31',
        };
        document.body.appendChild(element);
        await element.updateComplete;

        const companyInformation =
            element.shadowRoot.querySelector('.company-info-list').textContent;
        const sectorInformation = element.shadowRoot.querySelector('.sector-tags').textContent;
        assert.include(sectorInformation, element._i18n.t('company-form.industry-19'));
        assert.include(sectorInformation, element._i18n.t('company-form.industry-20'));
        assert.equal(element.shadowRoot.querySelectorAll('.sector-tags .job-tag').length, 2);

        // Industries are rendered as a full width entry of the company description list
        assert.isNotNull(
            element.shadowRoot.querySelector('.company-info-list .company-info-wide .sector-tags'),
        );

        // Every label of the company description list is a definition term without a colon
        const labels = Array.from(element.shadowRoot.querySelectorAll('.company-info-list dt'));
        assert.isAbove(labels.length, 0);
        labels.forEach((label) => assert.notMatch(label.textContent.trim(), /:$/));

        assert.include(companyInformation, '2750');
        assert.include(companyInformation, '6200');

        element.remove();
    });
});

suite('jobOfferForm area normalization', () => {
    test('should normalize legacy single values to canonical arrays', () => {
        assert.deepEqual(normalizeAreaOfInterestValues('Science'), ['natural-sciences']);
        assert.deepEqual(normalizeAreaOfInterestValues('Wissenschaft'), ['natural-sciences']);
        assert.deepEqual(normalizeAreaOfInterestValues(['IT', 'Management']), ['it', 'management']);
    });
});

suite('URL normalization', () => {
    test('should add HTTPS when no HTTP(S) prefix is provided', () => {
        assert.equal(normalizeHttpUrl('example.org/path'), 'https://example.org/path');
        assert.equal(normalizeHttpUrl('  example.org  '), 'https://example.org');
    });

    test('should preserve existing URL schemes', () => {
        assert.equal(normalizeHttpUrl('http://example.org'), 'http://example.org');
        assert.equal(normalizeHttpUrl('https://example.org'), 'https://example.org');
        assert.equal(normalizeHttpUrl('ftp://example.org'), 'ftp://example.org');
    });

    test('should only validate HTTP(S) URLs', () => {
        assert.isTrue(isValidHttpUrl('example.org'));
        assert.isTrue(isValidHttpUrl('http://example.org'));
        assert.isFalse(isValidHttpUrl('ftp://example.org'));
        assert.isFalse(isValidHttpUrl('not a valid URL'));
        assert.isFalse(isValidHttpUrl('example .org'));
        assert.isFalse(isValidHttpUrl('example'));
        assert.isTrue(isValidHttpUrl('', {allowEmpty: true}));
    });
});

suite('jobOfferForm partner company handling', () => {
    test('should normalize company partner flags', () => {
        assert.isTrue(normalizePartnerCompanyValue(true));
        assert.isTrue(normalizePartnerCompanyValue(1));
        assert.isTrue(normalizePartnerCompanyValue('true'));
        assert.isTrue(normalizePartnerCompanyValue('ja'));
        assert.isFalse(normalizePartnerCompanyValue(false));
        assert.isFalse(normalizePartnerCompanyValue(0));
        assert.isFalse(normalizePartnerCompanyValue('false'));
        assert.isFalse(normalizePartnerCompanyValue(undefined));
    });

    test('should show when selected company data belongs to a partner', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }
        const element = document.createElement(tagName);
        element._jobOfferType = 'external';
        document.body.appendChild(element);

        element._setCompanyData({name: 'Partner GmbH', partnerunternehmen: 'true'});
        await element.updateComplete;
        assert.isTrue(element._isFromPartnerCompany);
        assert.isNotNull(element.shadowRoot.querySelector('.partner-company-status'));

        element._setCompanyData({name: 'Other GmbH', partnerunternehmen: false});
        await element.updateComplete;
        assert.isFalse(element._isFromPartnerCompany);
        assert.isNull(element.shadowRoot.querySelector('.partner-company-status'));
        element.remove();
    });
});

suite('company data handling', () => {
    test('should create the shared company form when it is missing', async () => {
        const element = document.createElement('dbp-bulletin-generate-companies');
        element.entryPointUrl = 'https://api.example.org';
        element.auth = {token: 'token'};
        const originalFetch = globalThis.fetch;
        const requests = [];
        globalThis.fetch = async (url, options = {}) => {
            requests.push({url, options});
            if (!options.method) {
                return {ok: true, json: async () => ({'hydra:member': []})};
            }
            return {ok: true, json: async () => ({identifier: 'company-form-id'})};
        };

        try {
            assert.equal(await element._getOrCreateCompanyFormIdentifier(), 'company-form-id');
            assert.lengthOf(requests, 2);
            assert.equal(requests[1].options.method, 'POST');
            assert.equal(JSON.parse(requests[1].options.body).frontendKey, 'bulletin-company');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('should build a company edit URL', () => {
        const element = document.createElement('dbp-bulletin-generate-companies');
        element.basePath = '/app/';
        element.lang = 'en';

        assert.equal(
            element._getActivityUrl('manage-fields', 'form-id/submission-id/edit'),
            '/app/en/manage-fields/form-id/submission-id/edit',
        );
    });

    test('should build generated companies with supported company fields', () => {
        const company = buildRandomCompany(2, 1234567890);

        assert.deepEqual(Object.keys(company), COMPANY_FIELDS);
        assert.match(company.name, /#67890-3$/);
        assert.equal(company.email, 'contact-1234567890-3@example.org');
        assert.isArray(company.branchen);
        assert.isAtLeast(company.branchen.length, 1);
    });

    test('should retain only supported company fields', () => {
        const companyData = Object.fromEntries(COMPANY_FIELDS.map((field) => [field, field]));
        companyData.sort_order = 1;

        assert.deepEqual(Object.keys(pickCompanyData(companyData)), COMPANY_FIELDS);
        assert.notProperty(pickCompanyData(companyData), 'sort_order');
    });

    test('should canonicalize supported legacy company fields', () => {
        assert.deepEqual(
            pickCompanyData({
                companyName: 'Example Ltd',
                department: 'Research',
                relation_partner_branchen: ['19', '20'],
                country: 'AT',
            }),
            {name: 'Example Ltd', abteilung: 'Research', branchen: ['19', '20']},
        );
    });
});

suite('job generator data handling', () => {
    test('should mark generated job offers in additional data', () => {
        const element = document.createElement('dbp-bulletin-generate-jobs');
        const jobOffer = element._buildRandomJobOffer(0, 'internal');

        assert.isTrue(jobOffer.additionalData.generatedByJobGenerator);
        assert.isNumber(jobOffer.additionalData.salary);
        assert.isNotNull(parseMonthlySalary(jobOffer.additionalData.salary));
    });

    test('should allow submitters to read generated applications', () => {
        const element = document.createElement('dbp-bulletin-generate-jobs');
        const jobOffer = element._buildRandomJobOffer(0, 'internal');

        assert.isTrue(jobOffer.grantBasedSubmissionAuthorization);
        assert.deepEqual(jobOffer.allowedActionsWhenSubmitted, ['read']);
    });
});

suite('career profile generator links', () => {
    test('should retain identifiers returned by the API in the generation report', async () => {
        const element = document.createElement('dbp-bulletin-generate-career-profiles');
        element.auth = {_roles: ['ROLE_BULLETIN_ADMIN'], token: 'test-token'};
        element.entryPointUrl = 'https://api.example.org';
        element._profileCount = '1';
        element._i18n = {t: (key) => key};
        element._buildRandomCareerProfile = () => ({name: 'Generated profile'});
        const originalFetch = globalThis.fetch;
        globalThis.fetch = async () => ({
            ok: true,
            json: async () => ({identifier: 'profile-123'}),
        });

        try {
            await element._handleGenerate();
            assert.deepEqual(element._report.created, [
                {name: 'Generated profile', identifier: 'profile-123'},
            ]);
            assert.isEmpty(element._report.errors);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('should render localized direct profile links with an encoded identifier', async () => {
        const element = document.createElement('dbp-bulletin-generate-career-profiles');
        element.auth = {_roles: ['ROLE_BULLETIN_ADMIN']};
        element._report = {
            created: [{name: 'Generated profile', identifier: 'profile #123'}],
            errors: [],
        };
        document.body.appendChild(element);

        try {
            for (const [lang, basePath, label] of [
                ['en', '/app', 'View career profile'],
                ['de', '/app/', 'Karriereprofil ansehen'],
            ]) {
                element.lang = lang;
                element.basePath = basePath;
                await element.updateComplete;
                const link = element.shadowRoot.querySelector('.report-links a');
                assert.equal(
                    link.getAttribute('href'),
                    `/app/${lang}/browse-career-profiles/profile/profile%20%23123`,
                );
                assert.equal(link.textContent.trim(), label);
                assert.include(link.closest('li').textContent, 'Generated profile');
            }
        } finally {
            element.remove();
        }
    });
});

suite('jobOfferForm validation', () => {
    test('should reject a new offer deadline before today even with an earlier publication date', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, new JobOfferModule().getEditFormComponent());
        }
        const element = document.createElement(tagName);
        const today = toLocalIsoDate();
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        element._publishedAt = toLocalIsoDate(yesterday);
        element._deadline = toLocalIsoDate(yesterday);
        element._title = 'Example job';
        element._description = 'Example description';
        element._organization = 'Example organization';
        element._areasOfInterest = ['it'];
        element._weeklyHoursMin = '20';
        element._weeklyHoursMax = '40';
        document.body.appendChild(element);
        await element.updateComplete;

        assert.isFalse(element._isFormValid);
        const t = (key) => key;
        assert.include(
            element._getValidationNotificationBody(t),
            'create-job-offer.validation-deadline-before-created',
        );
        assert.isNull(await element.submit());
        const field = element.shadowRoot.querySelector('[name="deadline"]');
        await field.updateComplete;
        assert.include(
            field.errorMessages,
            element._i18n.t('create-job-offer.validation-deadline-before-created'),
        );
        assert.equal(field.min, today);
        for (const lang of ['en', 'de']) {
            element.lang = lang;
            await element.updateComplete;
            assert.deepEqual(field.customValidator(element._deadline), [
                element._i18n.t('create-job-offer.validation-deadline-before-created', {lng: lang}),
            ]);
        }

        element._deadline = today;
        assert.isTrue(element._isFormValid);
        assert.deepEqual(element._getDeadlineValidationMessages(), []);
        element.remove();
    });

    test('should use the original creation day when editing, allowing that day and past deadlines', () => {
        const tagName = 'test-job-offer-edit-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, new JobOfferModule().getEditFormComponent());
        }
        const element = document.createElement(tagName);
        element.existingForm = {dateCreated: new Date(2025, 3, 3, 15).toISOString()};
        element._publishedAt = '2025-04-01';
        element._deadline = '2025-04-02';
        assert.equal(element._creationDate, '2025-04-03');
        assert.deepEqual(
            element._getDeadlineValidationMessages(element._deadline, (key) => key),
            ['create-job-offer.validation-deadline-before-created'],
        );
        for (const deadline of ['2025-04-03', '2025-04-04']) {
            element._deadline = deadline;
            assert.deepEqual(element._getDeadlineValidationMessages(), []);
        }
        for (const dateCreated of [undefined, 'invalid']) {
            element.existingForm = {dateCreated};
            assert.equal(element._creationDate, '');
        }
    });

    test('should only parse numeric monthly salaries with cents', () => {
        for (const [value, expected] of [
            ['3277.30', 3277.3],
            [3277.3, 3277.3],
            ['2000', 2000],
            ['0', 0],
        ]) {
            assert.equal(parseMonthlySalary(value), expected);
        }
        for (const value of [
            '',
            null,
            undefined,
            '-1',
            '12.345',
            '€ 2000',
            '12/hour',
            'Infinity',
        ]) {
            assert.isNull(parseMonthlySalary(value));
        }
    });

    test('should render one optional numeric salary field and validate it', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, new JobOfferModule().getEditFormComponent());
        }
        const element = document.createElement(tagName);
        element._organization = 'Example organization';
        element._title = 'Example job';
        element._description = 'Example description';
        element._publishedAt = '2026-01-01';
        element._deadline = '2030-12-31';
        element._areasOfInterest = ['it'];
        element._weeklyHoursMin = '20';
        element._weeklyHoursMax = '40';
        document.body.appendChild(element);
        await element.updateComplete;

        const field = element.shadowRoot.querySelector('dbp-number-element[name="salary"]');
        await field.updateComplete;
        const input = field.shadowRoot.querySelector('input');
        assert.equal(input.type, 'number');
        assert.equal(input.min, '0');
        assert.equal(input.step, '0.01');
        assert.isFalse(input.required);
        assert.isNull(element.shadowRoot.querySelector('[name="salary-en"]'));
        assert.isTrue(element._isFormValid);

        input.value = '3277.30';
        input.dispatchEvent(new Event('input', {bubbles: true}));
        assert.equal(element._salary, '3277.30');
        assert.isTrue(element._isFormValid);

        for (const value of ['-1', '12.345', '333.333']) {
            input.value = value;
            input.dispatchEvent(new Event('input', {bubbles: true}));
            assert.isFalse(element._isFormValid);
            assert.include(
                element._getValidationNotificationBody((key) => key),
                'create-job-offer.salary-invalid',
            );
            await element.updateComplete;
            assert.equal(
                field.description,
                element._i18n.t('manage-job-offers.field-salary-description'),
            );
        }
        await element.updateComplete;
        assert.isTrue(element._focusFirstInvalidField());
        await new Promise((resolve) => setTimeout(resolve));
        assert.equal(element.shadowRoot.activeElement, field);

        input.value = '';
        input.dispatchEvent(new Event('input', {bubbles: true}));
        assert.isTrue(element._isFormValid);
        element.remove();
    });

    test('should describe contract duration and use the general part-time label in both languages', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, new JobOfferModule().getEditFormComponent());
        }
        const element = document.createElement(tagName);
        document.body.appendChild(element);

        try {
            for (const [lang, expected] of Object.entries({
                de: {
                    description: 'z.B. „bis Juni 2027“, „1 Jahr“ oder „unbefristet“',
                    category: 'Teilzeitstelle',
                },
                en: {
                    description: 'e.g. "until June 2027", "1 year" or "unlimited"',
                    category: 'Part-time position',
                },
            })) {
                element.lang = lang;
                await element.updateComplete;

                for (const name of ['contract-duration', 'contract-duration-en']) {
                    assert.equal(
                        element.shadowRoot
                            .querySelector(`[name="${name}"]`)
                            .getAttribute('description'),
                        expected.description,
                    );
                }
                assert.equal(
                    element._i18n.t(
                        'manage-job-offers.job-category-non-scientific-part-time-position',
                    ),
                    expected.category,
                );
            }
        } finally {
            element.remove();
        }
    });

    test('should retain old salary text for correction and load numeric salaries', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, new JobOfferModule().getEditFormComponent());
        }
        const element = document.createElement(tagName);
        document.body.appendChild(element);
        for (const data of [
            {salary: '€ 12/hour'},
            {salary: '', salaryEn: '€ 12/hour'},
            {salary: 3277.3},
            {salary: 0},
        ]) {
            element.existingForm = {additionalData: data};
            await element.updateComplete;
            const field = element.shadowRoot.querySelector('[name="salary"]');
            await field.updateComplete;
            if (typeof data.salary === 'number') {
                assert.equal(element._salary, String(data.salary));
                assert.isTrue(element._isSalaryValid());
                assert.equal(field.shadowRoot.querySelector('input').value, String(data.salary));
            } else {
                assert.equal(element._salary, '€ 12/hour');
                assert.include(field.description, '€ 12/hour');
                assert.isFalse(element._isSalaryValid());
            }

            const input = field.shadowRoot.querySelector('input');
            for (const value of ['333.333', '333.33', '']) {
                input.value = value;
                input.dispatchEvent(new Event('input', {bubbles: true}));
                await element.updateComplete;
                assert.equal(
                    field.description,
                    element._i18n.t('manage-job-offers.field-salary-description'),
                );
                assert.equal(element._isSalaryValid(), value !== '333.333');
            }
        }
        element.remove();
    });

    test('should save a shared numeric salary when creating and editing offers', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, new JobOfferModule().getEditFormComponent());
        }
        const originalFetch = globalThis.fetch;
        const requests = [];
        const element = document.createElement(tagName);
        globalThis.fetch = async (url, options) => {
            requests.push({method: options.method, data: JSON.parse(options.body)});
            return {ok: true, json: async () => ({identifier: 'job-1'})};
        };
        document.body.appendChild(element);
        try {
            await element.updateComplete;
            element.auth = {token: 'token'};
            element.entryPointUrl = 'https://example.invalid';
            for (const existingForm of [
                null,
                {formId: 'job-1', additionalData: {salary: 'Old salary', salaryEn: 'Old salary'}},
            ]) {
                element.existingForm = existingForm;
                await element.updateComplete;
                element._organization = 'Example organization';
                element._title = 'Example job';
                element._description = 'Example description';
                element._publishedAt = '2026-01-01';
                element._deadline = '2030-12-31';
                element._areasOfInterest = ['it'];
                element._weeklyHoursMin = '20';
                element._weeklyHoursMax = '40';

                element._salary = 'Not a number';
                assert.isNull(await element.submit());
                const previousRequestCount = requests.length;
                element._salary = '3277.30';
                assert.isNotNull(await element.submit());
                assert.lengthOf(requests, previousRequestCount + 1);
                assert.equal(requests.at(-1).data.additionalData.salary, 3277.3);
                assert.equal(requests.at(-1).data.additionalData.salaryEn, '');
            }
            assert.deepEqual(
                requests.map((request) => request.method),
                ['POST', 'PATCH'],
            );
        } finally {
            globalThis.fetch = originalFetch;
            element.remove();
        }
    });

    test('should format numeric salaries in both languages and preserve legacy text', () => {
        const element = document.createElement('dbp-bulletin-job-offer-detail');
        for (const lang of ['de', 'en']) {
            element.lang = lang;
            assert.equal(
                element._getLocalizedMonthlySalary({salary: 3277.3, salaryEn: 'Old salary'}),
                new Intl.NumberFormat(lang, {style: 'currency', currency: 'EUR'}).format(3277.3),
            );
            assert.equal(element._getLocalizedMonthlySalary({salary: '€ 12/hour'}), '€ 12/hour');
            assert.equal(element._getLocalizedMonthlySalary({}), '');
        }
    });

    test('should show translated areas of interest in alphabetical order', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, new JobOfferModule().getEditFormComponent());
        }

        const element = document.createElement(tagName);
        element.lang = 'de';
        document.body.appendChild(element);
        await element.updateComplete;

        const field = element.shadowRoot.querySelector('[name="area-of-interest"]');
        await field.updateComplete;
        const labels = [...field.shadowRoot.querySelectorAll('select option')].map((option) =>
            option.textContent.trim(),
        );

        assert.isAbove(labels.length, 1);
        assert.deepEqual(
            labels,
            [...labels].sort((a, b) => a.localeCompare(b, 'de')),
        );
        assert.equal(field.items.physics, 'Physik');
        element.remove();
    });

    test('should explain application retention below the end of publication row in both languages', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }

        const element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;

        for (const lang of ['en', 'de']) {
            element.lang = lang;
            await element._i18n.changeLanguage(lang);
            element.requestUpdate();
            await element.updateComplete;

            // The notice is normal text directly below the row that contains the field
            const key = 'manage-job-offers.field-deadline-notice';
            const notice = element.shadowRoot.querySelector('.deadline-notice');
            assert.isNotNull(notice.previousElementSibling.querySelector('[name="deadline"]'));
            assert.equal(notice.textContent.trim(), element._i18n.t(key));
            assert.notEqual(notice.textContent.trim(), key);
        }

        assert.isNull(element.shadowRoot.querySelector('dbp-button-tooltip'));
        assert.isNull(element.shadowRoot.querySelector('.application-deadline-notice'));
        element.remove();
    });

    test('should focus the first invalid job offer field', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }

        const element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;

        const mandatoryPanel = element.shadowRoot.querySelector('#job-offer-panel-mandatory');
        const areaOfInterestField = mandatoryPanel.querySelector('[name="area-of-interest"]');
        assert.isTrue(areaOfInterestField.required);
        assert.isBelow(
            [...mandatoryPanel.querySelectorAll('[name]')].indexOf(areaOfInterestField),
            [...mandatoryPanel.querySelectorAll('[name]')].findIndex(
                (field) => field.getAttribute('name') === 'weekly-hours',
            ),
        );
        assert.isNull(
            element.shadowRoot.querySelector('#job-offer-panel-optional [name="area-of-interest"]'),
        );

        // The organization select has no inline validation, so its error is rendered by the form
        assert.isNull(element.shadowRoot.querySelector('.organization-field .validation-errors'));
        element._showValidationErrors = true;
        await element.updateComplete;
        assert.isNotNull(
            element.shadowRoot.querySelector('.organization-field .validation-errors'),
        );

        element._organization = 'Example organization';
        await element.updateComplete;
        assert.isNull(element.shadowRoot.querySelector('.organization-field .validation-errors'));
        assert.isTrue(element._focusFirstInvalidField());
        assert.equal(element.shadowRoot.activeElement?.getAttribute('name'), 'title');

        // All invalid fields show their inline error, not only the focused one
        const errorFields = [
            ...element.shadowRoot.querySelectorAll('dbp-string-element, dbp-date-element'),
        ]
            .filter((field) => field.errorMessages?.length > 0)
            .map((field) => field.getAttribute('name'));
        assert.includeMembers(errorFields, ['title', 'description', 'deadline']);
        element.remove();
    });

    test('should list the missing required fields in the validation notification', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }

        const element = document.createElement(tagName);
        const t = (key, options) => (options?.count ? `${key}:${options.count}` : key);

        // The publication date is prefilled with today
        assert.deepEqual(element._getMissingRequiredFieldLabels(t), [
            'manage-job-offers.field-organization',
            'manage-job-offers.field-job-title',
            'manage-job-offers.field-description',
            'manage-job-offers.field-area-of-interest',
            'hours-range.label',
            'manage-job-offers.field-deadline',
        ]);

        element._organization = 'Example organization';
        element._titleEn = 'Software developer';
        element._weeklyHoursMin = '20';
        element._weeklyHoursMax = '40';
        element._publishedAt = '2030-08-22';
        element._deadline = '2030-07-22';

        // Started English text only requires the missing English description
        assert.deepEqual(element._getMissingRequiredFieldLabels(t), [
            'manage-job-offers.field-description-en',
            'manage-job-offers.field-area-of-interest',
            'manage-job-offers.field-deadline',
        ]);
        assert.equal(
            element._getValidationNotificationBody(t),
            [
                'create-job-offer.validation-missing-fields:3',
                '• manage-job-offers.field-description-en',
                '• manage-job-offers.field-area-of-interest',
                '• manage-job-offers.field-deadline',
                '',
                'create-job-offer.validation-deadline-before-published',
            ].join('\n'),
        );

        element._descriptionEn = 'Job description';
        element._deadline = '2030-09-22';
        assert.isFalse(element._isFormValid);
        element._areasOfInterest = ['it'];
        assert.deepEqual(element._getMissingRequiredFieldLabels(t), []);
        assert.isTrue(element._isFormValid);
    });

    test('should not focus a URL that the application validator accepts', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }

        const element = document.createElement(tagName);
        element._organization = 'Example organization';
        element._title = 'Example job';
        element._description = 'Example description';
        element._publishedAt = '';
        element._deadline = '2030-12-31';
        element._areasOfInterest = ['it'];
        element._weeklyHoursMin = '20';
        element._weeklyHoursMax = '40';
        element._linkUrl = 'https://www.example.at';
        document.body.appendChild(element);
        await element.updateComplete;

        assert.isTrue(element._validateUrlFields());
        assert.isTrue(element._focusFirstInvalidField());
        assert.equal(element.shadowRoot.activeElement?.getAttribute('name'), 'published-at');
        element.remove();
    });

    test('should provide job offer overview row actions', async () => {
        const module = new JobOfferModule();
        let editedFormId = null;
        const context = {
            host: {
                lang: 'en',
                handleOpenEditFormDialog: (formId) => (editedFormId = formId),
            },
            form: {formId: 'job-1', formName: 'Developer'},
        };
        let openedContext = null;
        module._openManageFormsPreview = (value) => (openedContext = value);

        const actions = module.getManageFormsOverviewActions(context, [
            {
                id: 'open-submissions',
                iconName: 'list',
                placements: ['inline'],
                title: 'Show submissions',
                ariaLabel: 'Show submissions',
                handler: () => {},
            },
            {
                id: 'edit',
                iconName: 'pencil',
                placements: ['dropdown'],
                title: 'Edit',
                ariaLabel: 'Edit Developer',
                handler: ({form}) => (editedFormId = form.formId),
            },
        ]);
        const applicantsAction = actions.find((action) => action.id === 'open-submissions');
        const action = actions.find((action) => action.id === 'preview-job-offer');
        const editAction = actions.find((action) => action.id === 'edit');
        assert.deepEqual(
            actions.map((rowAction) => rowAction.id),
            ['preview-job-offer', 'edit', 'open-submissions'],
        );
        // The open-submissions action stays visible outside of the row actions menu
        assert.equal(applicantsAction.iconName, 'list');
        assert.deepEqual(applicantsAction.placements, ['inline']);
        assert.equal(action.id, 'preview-job-offer');
        assert.equal(action.iconName, 'keyword-research');
        assert.include(action.ariaLabel, 'Developer');
        assert.equal(editAction.iconName, 'pencil');
        assert.include(editAction.ariaLabel, 'Developer');
        assert.deepEqual(editAction.placements, ['row']);

        await action.handler(context);
        assert.equal(openedContext, context);

        editAction.handler(context);
        assert.equal(editedFormId, 'job-1');
    });

    test('should switch between the mandatory and optional fields with tabs', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }
        const element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;

        const root = element.shadowRoot;
        const mandatoryTab = root.querySelector('#job-offer-tab-mandatory');
        const optionalTab = root.querySelector('#job-offer-tab-optional');
        const mandatoryPanel = root.querySelector('#job-offer-panel-mandatory');
        const optionalPanel = root.querySelector('#job-offer-panel-optional');

        // The mandatory fields are shown first
        assert.equal(mandatoryTab.getAttribute('aria-selected'), 'true');
        assert.equal(optionalTab.getAttribute('aria-selected'), 'false');
        // Both tabs are reachable with Tab, including the inactive one
        assert.equal(mandatoryTab.tabIndex, 0);
        assert.equal(optionalTab.tabIndex, 0);
        assert.equal(mandatoryTab.getAttribute('aria-controls'), mandatoryPanel.id);
        assert.equal(optionalTab.getAttribute('aria-controls'), optionalPanel.id);
        assert.equal(mandatoryPanel.getAttribute('aria-labelledby'), mandatoryTab.id);
        assert.equal(optionalPanel.getAttribute('aria-labelledby'), optionalTab.id);
        assert.isFalse(mandatoryPanel.hidden);
        assert.isTrue(optionalPanel.hidden);

        // Optional fields stay rendered in the hidden panel, so their values are kept
        for (const fieldName of ['application-deadline', 'start-date', 'salary']) {
            assert.isNotNull(optionalPanel.querySelector(`[name="${fieldName}"]`));
        }

        optionalTab.click();
        await element.updateComplete;
        assert.equal(optionalTab.getAttribute('aria-selected'), 'true');
        assert.equal(mandatoryTab.getAttribute('aria-selected'), 'false');
        assert.equal(mandatoryTab.tabIndex, 0);
        assert.equal(optionalTab.tabIndex, 0);
        assert.isTrue(mandatoryPanel.hidden);
        assert.isFalse(optionalPanel.hidden);

        // Arrow keys move the selection and the focus to the other tab
        optionalTab.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true}));
        await element.updateComplete;
        // The focus is moved after the re-render has finished
        await new Promise((resolve) => setTimeout(resolve));
        assert.equal(mandatoryTab.getAttribute('aria-selected'), 'true');
        assert.equal(root.activeElement, mandatoryTab);

        // End and Home jump to the last and first tab
        mandatoryTab.dispatchEvent(new KeyboardEvent('keydown', {key: 'End', bubbles: true}));
        await element.updateComplete;
        await new Promise((resolve) => setTimeout(resolve));
        assert.equal(root.activeElement, optionalTab);
        optionalTab.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home', bubbles: true}));
        await element.updateComplete;
        await new Promise((resolve) => setTimeout(resolve));
        assert.equal(root.activeElement, mandatoryTab);

        // Arrow keys navigate from the focused tab, even if it isn't the selected one,
        // e.g. after a screen reader moved the focus in browse mode
        optionalTab.focus();
        optionalTab.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true}));
        await element.updateComplete;
        await new Promise((resolve) => setTimeout(resolve));
        assert.equal(mandatoryTab.getAttribute('aria-selected'), 'true');
        assert.equal(root.activeElement, mandatoryTab);

        element.remove();
    });

    test('should provide the employer column for the manage job offers overview', () => {
        const host = {universityShortName: 'Example University', lang: 'en'};
        const [column] = new JobOfferModule().getManageFormsOverviewColumns({host});

        assert.equal(column.field, 'employer');
        assert.equal(column.widthGrow, 1);
        assert.equal(column.title('en'), 'Employer');
        assert.equal(column.title('de'), 'Arbeitgeber');
        assert.equal(
            column.getValue({
                additionalData: {jobOfferType: 'external', companyName: 'Example Company'},
            }),
            'Example Company',
        );
        assert.equal(
            column.getValue({additionalData: {jobOfferType: 'internal'}}),
            'Example University',
        );

        // Without a university short name the generic label is shown
        host.universityShortName = '';
        assert.equal(column.getValue({additionalData: {jobOfferType: 'internal'}}), 'University');
    });

    test('should always offer internal and external jobs for creation', () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }
        const element = document.createElement(tagName);
        const t = (key) => key;

        assert.deepEqual(Object.keys(element._getJobTypeItems(t)), ['internal', 'external']);
    });

    test('should accept external job URLs with or without an HTTP(S) prefix', () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }
        const element = document.createElement(tagName);

        element._externalJobUrl = 'www.test.at';
        assert.isTrue(element._isExternalJobUrlValid());

        element._externalJobUrl = 'https://www.test.at';
        assert.isTrue(element._isExternalJobUrlValid());

        element._externalJobUrl = 'http://www.test.at';
        assert.isTrue(element._isExternalJobUrlValid());
    });

    test('should preset the local publication date for new and reset forms', () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }

        assert.equal(toLocalIsoDate(new Date(2026, 8, 21)), '2026-09-21');

        const beforeCreation = toLocalIsoDate();
        const element = document.createElement(tagName);
        const afterCreation = toLocalIsoDate();
        assert.include([beforeCreation, afterCreation], element._publishedAt);

        element._publishedAt = '2020-01-01';
        element.resetForm();
        assert.equal(element._publishedAt, toLocalIsoDate());
    });

    test('should preserve the publication date when editing an existing form', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }

        const element = document.createElement(tagName);
        element.existingForm = {additionalData: {publishedAt: '2025-04-03'}};
        document.body.appendChild(element);
        await element.updateComplete;

        assert.equal(element._publishedAt, '2025-04-03');
        element.remove();
    });

    test('should preserve empty weekly hours bounds when editing an existing form', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }

        for (const {weeklyHoursMin, weeklyHoursMax} of [
            {weeklyHoursMin: '20', weeklyHoursMax: ''},
            {weeklyHoursMin: '', weeklyHoursMax: '20'},
        ]) {
            const element = document.createElement(tagName);
            element.existingForm = {
                additionalData: {weeklyHours: '20', weeklyHoursMin, weeklyHoursMax},
            };
            document.body.appendChild(element);
            await element.updateComplete;

            assert.equal(element._weeklyHoursMin, weeklyHoursMin);
            assert.equal(element._weeklyHoursMax, weeklyHoursMax);
            element.remove();
        }
    });

    test('should expose job offer URL fields as URL inputs', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }
        const element = document.createElement(tagName);
        element._jobOfferType = 'external';
        document.body.appendChild(element);
        await element.updateComplete;

        for (const fieldName of ['external-job-url', 'link-url', 'link-url-en']) {
            const field = element.shadowRoot.querySelector(`[name="${fieldName}"]`);
            await field.updateComplete;
            assert.equal(field.shadowRoot.querySelector('input').type, 'url');
        }

        element.remove();
    });

    test('should require at least one weekly hours bound and allow an empty application deadline', () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }

        const element = document.createElement(tagName);
        element._title = 'Software developer';
        element._description = 'Job description';
        element._publishedAt = '2030-07-22';
        element._deadline = '2030-08-22';
        element._applicationDeadline = '';
        element._organization = 'Example University';
        element._areasOfInterest = ['it'];

        assert.isFalse(element._isFormValid);

        // Both the minimum and the maximum weekly hours are mandatory
        element._weeklyHoursMin = '20';
        assert.isFalse(element._isFormValid);

        element._weeklyHoursMin = '';
        element._weeklyHoursMax = '40';
        assert.isFalse(element._isFormValid);

        element._weeklyHoursMin = '20';
        element._weeklyHoursMax = '20';
        assert.isTrue(element._isFormValid);

        element._weeklyHoursMax = 'invalid';
        assert.isFalse(element._isFormValid);

        element._weeklyHoursMin = '40';
        element._weeklyHoursMax = '20';
        assert.isFalse(element._isFormValid);

        element._weeklyHoursMin = '20';
        element._weeklyHoursMax = '40';
        assert.isTrue(element._isFormValid);

        element._linkUrl = 'not a valid URL';
        assert.isFalse(element._isFormValid);

        element._linkUrl = 'details.example.org';
        assert.isTrue(element._isFormValid);

        element._linkUrlEn = 'localhost';
        assert.isFalse(element._isFormValid);
    });

    test('should require title and description in either German or English', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }

        const element = document.createElement(tagName);
        element._publishedAt = '2030-07-22';
        element._deadline = '2030-08-22';
        element._organization = 'Example organization';
        element._areasOfInterest = ['it'];
        element._weeklyHoursMin = '20';
        element._weeklyHoursMax = '40';
        document.body.appendChild(element);
        await element.updateComplete;

        const field = (name) => element.shadowRoot.querySelector(`[name="${name}"]`);

        // Without any text the German fields are required, the English ones are not
        assert.isFalse(element._isFormValid);
        assert.isTrue(field('title').required);
        assert.isTrue(field('description').required);
        assert.isFalse(field('title-en').required);
        assert.isFalse(field('description-en').required);

        // Once English text was started, only the English fields are required
        element._titleEn = 'Software developer';
        await element.updateComplete;
        assert.isFalse(element._isFormValid);
        assert.isFalse(field('title').required);
        assert.isFalse(field('description').required);
        assert.isTrue(field('description-en').required);

        // A complete English text makes the German fields optional
        element._descriptionEn = 'Job description';
        await element.updateComplete;
        assert.isTrue(element._isFormValid);
        assert.isFalse(field('title').required);
        assert.isFalse(field('description').required);

        // Mixing a German title with an English description is not enough
        element._titleEn = '';
        element._title = 'Softwareentwickler';
        assert.isFalse(element._isFormValid);

        // A complete German text is valid without English text
        element._descriptionEn = '';
        element._description = 'Stellenbeschreibung';
        await element.updateComplete;
        assert.isTrue(element._isFormValid);
        assert.isFalse(field('title-en').required);
        element.remove();
    });

    test('should clear required errors when moving a title or description to the other language', async () => {
        const tagName = 'test-job-offer-edit-form-element';
        const JobOfferEditFormElement = new JobOfferModule().getEditFormComponent();
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferEditFormElement);
        }

        const element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;

        const field = (name) => element.shadowRoot.querySelector(`[name="${name}"]`);
        const enterText = async (name, value) => {
            const textField = field(name);
            await textField.updateComplete;
            const input = textField.shadowRoot.querySelector('input, textarea');
            input.value = value;
            input.dispatchEvent(new InputEvent('input', {bubbles: true, composed: true}));
            await element._revalidateLanguageTextFields();
        };

        try {
            for (const name of ['title', 'description']) {
                await enterText(name, 'Example text');
                await enterText(name, '');
                assert.isNotEmpty(field(name).errorMessages);

                await enterText(`${name}-en`, 'Example text');
                assert.isFalse(field(name).required);
                assert.isEmpty(field(name).errorMessages);
                assert.notInclude(
                    element._getMissingRequiredFieldLabels((key) => key),
                    `manage-job-offers.field-${name === 'title' ? 'job-title' : name}`,
                );

                await enterText(`${name}-en`, '');
                await enterText(name, 'Example text');
                assert.isFalse(field(`${name}-en`).required);
                assert.isEmpty(field(`${name}-en`).errorMessages);

                await enterText(name, '');
            }
        } finally {
            element.remove();
        }
    });

    test('should fall back to the other language for job offer texts', () => {
        assert.equal(getLocalizedJobOfferValue('Deutsch', 'English', 'de'), 'Deutsch');
        assert.equal(getLocalizedJobOfferValue('Deutsch', 'English', 'en'), 'English');
        assert.equal(getLocalizedJobOfferValue('', 'English', 'de'), 'English');
        assert.equal(getLocalizedJobOfferValue('Deutsch', '', 'en'), 'Deutsch');
        assert.equal(getLocalizedJobOfferValue(undefined, undefined, 'de'), '');
        assert.deepEqual(getLocalizedJobOfferList([], ['English'], 'de'), ['English']);
        assert.deepEqual(getLocalizedJobOfferList(['Deutsch'], null, 'en'), ['Deutsch']);
        assert.deepEqual(getLocalizedJobOfferList(['Deutsch'], ['English'], 'en'), ['English']);
    });
});

suite('hours range validation', () => {
    test('should match overlapping hours ranges', () => {
        assert.isTrue(isHoursRangeInRange('10', '16', '15', '20'));
        assert.isTrue(isHoursRangeInRange('18', '30', '15', '20'));
        assert.isTrue(isHoursRangeInRange('10', '30', '15', '20'));
        assert.isTrue(isHoursRangeInRange('20', '25', '15', '20'));

        assert.isFalse(isHoursRangeInRange('5', '14', '15', '20'));
        assert.isFalse(isHoursRangeInRange('21', '30', '15', '20'));
    });

    test('should use zero and forty for missing range bounds', () => {
        assert.isTrue(isHoursRangeInRange('', '16', '15', '20'));
        assert.isFalse(isHoursRangeInRange('', '14', '15', '20'));
        assert.isTrue(isHoursRangeInRange('18', '', '15', '20'));
        assert.isFalse(isHoursRangeInRange('21', '', '15', '20'));
    });

    test('should require both rendered inputs', async () => {
        const tagName = 'test-hours-range-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, HoursRangeElement);
        }
        const element = document.createElement(tagName);
        element.required = true;
        document.body.appendChild(element);
        await element.updateComplete;

        assert.isFalse(element.checkValidity());

        element.min = '20';
        await element.updateComplete;
        assert.isFalse(element.checkValidity());

        element.min = '';
        element.max = '40';
        await element.updateComplete;
        assert.isFalse(element.checkValidity());

        element.min = '20';
        await element.updateComplete;
        assert.isTrue(element.checkValidity());

        element.min = '50';
        await element.updateComplete;
        assert.isFalse(element.checkValidity());

        element.remove();
    });

    test('should emit the updated grouped validity immediately', async () => {
        const tagName = 'test-hours-range-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, HoursRangeElement);
        }
        const element = document.createElement(tagName);
        element.required = true;
        document.body.appendChild(element);
        await element.updateComplete;

        const minInput = element.renderRoot.querySelector('.hours-range-min');
        const maxInput = element.renderRoot.querySelector('.hours-range-max');
        let validity = null;
        element.addEventListener('change', (event) => {
            validity = event.detail.valid;
        });

        minInput.value = '20';
        minInput.dispatchEvent(new InputEvent('input', {bubbles: true, composed: true}));

        assert.isFalse(validity);
        assert.isTrue(maxInput.required);

        maxInput.value = '40';
        maxInput.dispatchEvent(new InputEvent('input', {bubbles: true, composed: true}));

        assert.isTrue(validity);
        element.remove();
    });

    test('should store a fixed number of hours as equal bounds', async () => {
        const tagName = 'test-hours-range-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, HoursRangeElement);
        }
        const element = document.createElement(tagName);
        element.allowExact = true;
        element.required = true;
        element.max = '30';
        document.body.appendChild(element);
        await element.updateComplete;

        let detail = null;
        element.addEventListener('change', (event) => {
            detail = event.detail;
        });

        // Different bounds start in range mode
        assert.isNull(element.renderRoot.querySelector('.hours-range-exact'));

        const toggle = element.renderRoot.querySelector('.hours-range-exact-toggle');
        toggle.checked = true;
        toggle.dispatchEvent(new Event('change'));
        await element.updateComplete;
        await element.updateComplete;

        // The already entered maximum is kept as the fixed value
        assert.deepEqual([detail.min, detail.max, detail.valid], ['30', '30', true]);

        const exactInput = element.renderRoot.querySelector('.hours-range-exact');
        assert.isNotNull(exactInput);
        assert.isNull(element.renderRoot.querySelector('.hours-range-min'));

        exactInput.value = '25';
        exactInput.dispatchEvent(new InputEvent('input', {bubbles: true, composed: true}));
        assert.deepEqual([detail.min, detail.max, detail.valid], ['25', '25', true]);

        exactInput.value = '';
        exactInput.dispatchEvent(new InputEvent('input', {bubbles: true, composed: true}));
        assert.isFalse(detail.valid);

        element.remove();
    });

    test('should start in exact mode for equal bounds', async () => {
        const tagName = 'test-hours-range-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, HoursRangeElement);
        }
        const element = document.createElement(tagName);
        element.allowExact = true;
        element.min = '20';
        element.max = '20';
        document.body.appendChild(element);
        await element.updateComplete;

        assert.isTrue(element.renderRoot.querySelector('.hours-range-exact-toggle').checked);
        assert.equal(element.renderRoot.querySelector('.hours-range-exact').value, '20');

        // Without allow-exact neither the checkbox nor the single input is shown
        element.allowExact = false;
        await element.updateComplete;
        assert.isNull(element.renderRoot.querySelector('.hours-range-exact-toggle'));
        assert.isNotNull(element.renderRoot.querySelector('.hours-range-min'));

        element.remove();
    });

    test('should show equal range bounds only once', () => {
        assert.equal(formatHoursRange('20', '20'), '20');
        assert.equal(formatHoursRange('20', '40'), '20 – 40');
        assert.equal(formatHoursRange('20', ''), '20');
        assert.equal(formatHoursRange('', '', '15'), '15');
    });

    test('should reject decimal values', () => {
        assert.isNull(parseOptionalHours('20.5'));
        assert.isNull(parseOptionalHours('20,5'));
        assert.equal(sanitizeHoursValue('20.5'), '20');
        assert.equal(sanitizeHoursValue('20,5'), '20');
    });

    test('should reject a minimum greater than the maximum', () => {
        assert.isTrue(isHoursRangeValid('', '20'));
        assert.isTrue(isHoursRangeValid('20', ''));
        assert.isTrue(isHoursRangeValid('20', '20'));
        assert.isTrue(isHoursRangeValid('20', '40'));
        assert.isTrue(isHoursRangeValid('20.5', '40'));
        assert.isFalse(isHoursRangeValid('40', '20'));
    });
});

suite('jobOfferForm error notifications', () => {
    test('should target create errors at the edit dialog notification', async () => {
        const originalFetch = globalThis.fetch;
        let notificationDetail = null;
        const notificationHandler = (event) => {
            notificationDetail = event.detail;
            event.preventDefault();
        };

        globalThis.fetch = async () => ({
            ok: false,
            status: 403,
            json: async () => ({}),
        });
        window.addEventListener('dbp-notification-send', notificationHandler, {capture: true});

        try {
            await apiCreateForm(
                {
                    auth: {token: 'token'},
                    entryPointUrl: 'https://example.invalid',
                    _i18n: {t: (key) => key},
                },
                {
                    name: 'Job offer',
                    localizedNames: [],
                    frontendKey: 'job-offer',
                },
                {errorNotificationTargetId: 'edit-form-dialog-notification'},
            );
        } finally {
            window.removeEventListener('dbp-notification-send', notificationHandler, {
                capture: true,
            });
            globalThis.fetch = originalFetch;
        }

        assert.equal(notificationDetail?.targetNotificationId, 'edit-form-dialog-notification');
        assert.equal(notificationDetail?.type, 'danger');
    });
});

suite('jobOfferForm application submission', () => {
    test('should allow submitters to read their submitted application', () => {
        assert.isTrue(JOB_OFFER_GRANT_BASED_SUBMISSION_AUTHORIZATION);
        assert.deepEqual(JOB_OFFER_ALLOWED_ACTIONS_WHEN_SUBMITTED, ['read']);
    });

    test('should detect a submitted application belonging to the current user', async () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        Object.defineProperties(element, {
            entryPointUrl: {value: 'https://example.invalid'},
            formIdentifier: {value: 'job-1'},
            auth: {value: {'user-id': 'user-1', token: 'token'}},
        });
        const originalFetch = globalThis.fetch;
        let requestUrl;
        let appliedEventReceived = false;
        element.addEventListener('dbp-job-offer-applied', () => {
            appliedEventReceived = true;
        });
        globalThis.fetch = async (url) => {
            requestUrl = url;
            return {
                ok: true,
                json: async () => ({'hydra:member': [{identifier: 'application-1'}]}),
            };
        };

        try {
            await element._checkAlreadyApplied();
        } finally {
            globalThis.fetch = originalFetch;
        }

        assert.equal(
            requestUrl,
            'https://example.invalid/formalize/submissions?formIdentifier=job-1&perPage=1&creatorIdEquals=user-1',
        );
        assert.isTrue(element._hasApplied);
        assert.isTrue(appliedEventReceived);
    });

    test('should define all fields submitted by the application form', () => {
        const schema = JSON.parse(getJobApplicationDataFeedSchema());

        assert.hasAllKeys(schema.properties, [
            'givenName',
            'familyName',
            'email',
            'title',
            'freeText',
        ]);
        assert.notProperty(schema.properties, 'personIdentifier');
        assert.notInclude(schema.required, 'personIdentifier');
    });

    test('should define localized names for all application fields', () => {
        const schema = JSON.parse(getJobApplicationDataFeedSchema());

        assert.deepEqual(schema.properties.givenName.localizedName, {
            de: 'Vorname',
            en: 'First name',
        });
        assert.deepEqual(schema.properties.familyName.localizedName, {
            de: 'Nachname',
            en: 'Family name',
        });
        assert.deepEqual(schema.properties.email.localizedName, {
            de: 'E-Mail-Adresse',
            en: 'Email address',
        });
        assert.deepEqual(schema.properties.title.localizedName, {
            de: 'Titel',
            en: 'Title',
        });
        assert.deepEqual(schema.properties.freeText.localizedName, {
            de: 'Bewerbungs-Text',
            en: 'Application text',
        });
    });

    test('should keep the long question in the application form in both languages', async () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        document.body.appendChild(element);

        try {
            for (const [lang, expectedLabel] of Object.entries({
                de: 'Optional können Sie auf sich aufmerksam machen, indem Sie Ihr Interesse an dieser Stelle begründen oder weiter unten Dateien hochladen.',
                en: 'Optionally, you can draw attention to yourself by explaining your interest in this job or uploading files below.',
            })) {
                element.lang = lang;
                await element.updateComplete;

                assert.equal(
                    element.shadowRoot.querySelector('[name="freeText"]').getAttribute('label'),
                    expectedLabel,
                );
            }
        } finally {
            element.remove();
        }
    });

    test('should define PDF, PNG and JPEG attachments in the application schema', () => {
        const schema = JSON.parse(getJobApplicationDataFeedSchema());

        assert.deepEqual(schema.files.attachments, {
            minNumber: 0,
            maxNumber: 5,
            maxSizeMb: 10,
            allowedMimeTypes: ['application/pdf', 'image/png', 'image/jpeg'],
            localizedName: {
                de: 'Dateien hochladen',
                en: 'Upload files',
            },
        });
    });

    test('should expose the current application schema through the job-offer module', () => {
        const schema = JSON.parse(new JobOfferModule().getDataFeedSchema());

        assert.equal(schema.properties.givenName.localizedName.en, 'First name');
    });

    test('should render the attachment upload without a loaded schema', () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        const template = element.render();

        assert.include(template.strings.join(''), 'class="file-upload-container"');
    });

    test('should restrict application uploads and describe allowed formats in both languages', async () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        document.body.appendChild(element);

        try {
            for (const [lang, expectedHint] of Object.entries({
                de: 'Erlaubte Dateiformate: PDF, PNG und JPEG.',
                en: 'Allowed file formats: PDF, PNG and JPEG.',
            })) {
                element.lang = lang;
                await element.updateComplete;

                const root = element.shadowRoot;
                const fileSource = root.querySelector('#file-source');
                assert.equal(
                    fileSource.getAttribute('allowed-mime-types'),
                    'application/pdf,image/png,image/jpeg',
                );
                assert.include(
                    root.querySelector('#attachment-upload-hint').textContent,
                    expectedHint,
                );
                assert.equal(
                    root
                        .querySelector('.upload-button--attachment')
                        .getAttribute('aria-describedby'),
                    'attachment-upload-hint',
                );

                for (const type of ['application/pdf', 'image/png', 'image/jpeg']) {
                    assert.isTrue(
                        fileSource.checkFileType(new File(['file'], 'application', {type})),
                    );
                }
                for (const type of [
                    'image/gif',
                    'image/svg+xml',
                    'text/plain',
                    'application/zip',
                ]) {
                    assert.isFalse(
                        fileSource.checkFileType(new File(['file'], 'application', {type})),
                    );
                }
            }
        } finally {
            element.remove();
        }
    });

    test('should not propagate attachment download modal close events', async () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;

        let closeEventPropagated = false;
        element.addEventListener('dbp-modal-closed', () => {
            closeEventPropagated = true;
        });

        const fileSink = element.shadowRoot.querySelector('#file-sink');
        fileSink.dispatchEvent(
            new CustomEvent('dbp-modal-closed', {
                detail: {id: 'modal-picker-dialog'},
                bubbles: true,
                composed: true,
            }),
        );

        assert.isFalse(closeEventPropagated);
    });

    test('should submit selected attachments without a loaded schema', async () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        const attachment = new File(['application'], 'application.pdf', {
            type: 'application/pdf',
        });
        element.entryPointUrl = 'https://example.invalid';
        element.formIdentifier = 'job-1';
        element.auth = {token: 'token'};
        element._getAttachmentGroupData().filesToSubmit.set('attachment-1', attachment);

        const originalFetch = globalThis.fetch;
        let requestBody;
        globalThis.fetch = async (_url, options) => {
            requestBody = options.body;
            return {ok: true};
        };

        try {
            await element._handleSubmission({formData: {}, submissionId: null});
        } finally {
            globalThis.fetch = originalFetch;
        }

        assert.deepEqual(requestBody.getAll('attachments[]'), [attachment]);
    });

    test('should show a security scan message when an attachment is rejected', async () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        element.entryPointUrl = 'https://example.invalid';
        element.formIdentifier = 'job-1';
        element.auth = {token: 'token'};
        await element._i18n.changeLanguage('en');

        const originalFetch = globalThis.fetch;
        let notificationDetail;
        const notificationHandler = (event) => {
            notificationDetail = event.detail;
            event.preventDefault();
        };
        window.addEventListener('dbp-notification-send', notificationHandler, {capture: true});
        globalThis.fetch = async () => ({
            ok: false,
            status: 400,
            json: async () => ({
                'relay:errorId': 'blob:create-file-data-file-does-not-validate-against-type',
                'relay:errorDetails': [
                    'clamav_check: Virus detected in application.pdf: test-signature',
                ],
            }),
        });

        try {
            await element._handleSubmission({formData: {}, submissionId: null});
        } finally {
            window.removeEventListener('dbp-notification-send', notificationHandler, {
                capture: true,
            });
            globalThis.fetch = originalFetch;
        }

        assert.equal(notificationDetail?.type, 'danger');
        assert.equal(
            notificationDetail?.body,
            'One or more attachments were rejected by the security scan. Remove or replace them and try again.',
        );
        assert.notInclude(notificationDetail?.body, 'test-signature');
    });

    test('should request only supported applicant local data', async () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        const originalFetch = globalThis.fetch;
        let requestUrl;
        globalThis.fetch = async (url) => {
            requestUrl = url;
            return {
                ok: true,
                json: async () => ({
                    givenName: 'Ada',
                    familyName: 'Lovelace',
                    localData: {
                        email: 'applicant@example.com',
                    },
                }),
            };
        };

        try {
            element.entryPointUrl = 'https://example.invalid';
            element.auth = {'user-id': 'user-1', token: 'token'};
            await element._loadLoggedInUserData();
        } finally {
            globalThis.fetch = originalFetch;
        }

        assert.equal(requestUrl, 'https://example.invalid/base/people/user-1?includeLocal=email');
        assert.equal(element._getLoggedInEmail(), 'applicant@example.com');
    });

    test('should submit email and free text without a person identifier', async () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        let submittedData;
        element.entryPointUrl = 'https://example.invalid';
        element.formIdentifier = 'job-1';
        element.auth = {token: 'token'};
        element._prefilledEmail = 'applicant@example.com';
        element._applicationDataFeedSchema = getJobApplicationDataFeedSchema();
        element._messageRef = {value: {value: 'Application message'}};
        element._validateApplicationForm = () => true;
        element._handleSubmission = async ({formData}) => {
            submittedData = formData;
        };

        await element._onApplySubmit({preventDefault() {}});

        assert.equal(submittedData.email, 'applicant@example.com');
        assert.equal(submittedData.freeText, 'Application message');
        assert.notProperty(submittedData, 'personIdentifier');
    });

    test('should submit an empty person identifier for legacy schemas', async () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        let submittedData;
        element.entryPointUrl = 'https://example.invalid';
        element.formIdentifier = 'job-1';
        element.auth = {token: 'token'};
        element._prefilledEmail = 'applicant@example.com';
        element._applicationDataFeedSchema = JSON.stringify({
            required: ['givenName', 'familyName', 'email', 'personIdentifier'],
        });
        element._messageRef = {value: {value: 'Application message'}};
        element._validateApplicationForm = () => true;
        element._handleSubmission = async ({formData}) => {
            submittedData = formData;
        };

        await element._onApplySubmit({preventDefault() {}});

        assert.equal(submittedData.personIdentifier, '');
    });
});

suite('jobOfferForm auth refresh handling', () => {
    test('should ignore token-only auth changes for submission checks', () => {
        assert.isFalse(
            hasSubmissionCheckContextChanged(
                {'login-status': 'logged-in', 'user-id': 'user-1', subject: 'user-1', token: 'a'},
                {'login-status': 'logged-in', 'user-id': 'user-1', subject: 'user-1', token: 'b'},
            ),
        );
    });

    test('should re-check when the logged-in user changes', () => {
        assert.isTrue(
            hasSubmissionCheckContextChanged(
                {'login-status': 'logged-in', 'user-id': 'user-1', subject: 'user-1'},
                {'login-status': 'logged-in', 'user-id': 'user-2', subject: 'user-2'},
            ),
        );
    });

    test('should not re-run prior-submission checks on token refresh', async () => {
        const tagName = 'test-job-offer-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, JobOfferFormElement);
        }

        const element = document.createElement(tagName);
        let checkCalls = 0;

        element.entryPointUrl = 'https://example.invalid';
        element.formIdentifier = 'job-1';
        element._checkAlreadyApplied = async () => {
            checkCalls += 1;
        };

        document.body.appendChild(element);

        element.auth = {
            'login-status': 'logged-in',
            'user-id': 'user-1',
            subject: 'user-1',
            token: 'token-1',
        };
        await element.updateComplete;

        element.auth = {
            'login-status': 'logged-in',
            'user-id': 'user-1',
            subject: 'user-1',
            token: 'token-2',
        };
        await element.updateComplete;

        element.auth = {
            'login-status': 'logged-in',
            'user-id': 'user-2',
            subject: 'user-2',
            token: 'token-3',
        };
        await element.updateComplete;

        assert.equal(checkCalls, 2);

        element.remove();
    });
});

suite('work locations city options', () => {
    test('should provide 253 unique cities with labels across the Austrian regions', () => {
        const regionCounts = {
            burgenland: 25,
            carinthia: 29,
            'lower-austria': 54,
            'upper-austria': 38,
            salzburg: 25,
            styria: 36,
            tyrol: 27,
            vorarlberg: 18,
            vienna: 1,
        };
        const cities = [];

        for (const [region, count] of Object.entries(regionCounts)) {
            const items = WorkLocationsElement.prototype._getCityItems.call({_region: region});
            assert.lengthOf(Object.keys(items), count);
            for (const [city, label] of Object.entries(items)) {
                assert.isString(label);
                assert.isNotEmpty(label);
                cities.push(city);
            }
        }

        assert.lengthOf(cities, 253);
        assert.equal(new Set(cities).size, cities.length);
    });

    test('should keep additional cities in their region with their display names', () => {
        const items = WorkLocationsElement.prototype._getCityItems.call({_region: 'styria'});
        assert.equal(items.graz, 'Graz');
        assert.equal(items.fuerstenfeld, 'Fürstenfeld');
        assert.equal(items.schladming, 'Schladming');
        assert.equal(items.groebming, 'Gröbming');
        assert.equal(items['sankt-barbara-im-muerztal'], 'Sankt Barbara im Mürztal');
        assert.notProperty(items, 'kitzbuehel');
        assert.notProperty(items, 'gmuend-in-kaernten');
    });
});

suite('work locations country selection', () => {
    test('should hide region selection when country is cleared', async () => {
        const tagName = 'test-work-locations-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, WorkLocationsElement);
        }

        const element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;

        assert.isNotNull(element.shadowRoot.querySelector('[name="work-location-region"]'));

        element._region = 'styria';
        element._city = 'graz';
        element._onCountryChange({detail: {value: ''}});
        await element.updateComplete;

        assert.equal(element._country, '');
        assert.equal(element._region, '');
        assert.equal(element._city, '');
        assert.isNull(element.shadowRoot.querySelector('[name="work-location-region"]'));

        element.remove();
    });

    test('should hide region selection for a non-Austria country', async () => {
        const tagName = 'test-work-locations-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, WorkLocationsElement);
        }

        const element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;

        element._region = 'styria';
        element._city = 'graz';
        element._onCountryChange({detail: {value: 'DE'}});
        await element.updateComplete;

        assert.equal(element._country, 'DE');
        assert.equal(element._region, '');
        assert.equal(element._city, '');
        assert.isNull(element.shadowRoot.querySelector('[name="work-location-region"]'));

        element._addLocation();
        const [added] = element.value;
        assert.equal(added.country, 'DE');
        assert.equal(added.region, '');
        assert.equal(added.city, '');

        element.remove();
    });
});

suite('work locations adding', () => {
    let element;
    let addButton;

    setup(async () => {
        const tagName = 'test-work-locations-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, WorkLocationsElement);
        }

        element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;
        addButton = element.shadowRoot.querySelector('.add-location-button');
    });

    teardown(() => {
        element.remove();
    });

    test('should not show bulletpoints before selected work locations', async () => {
        addButton.click();
        await element.updateComplete;

        const item = element.shadowRoot.querySelector('.selected-location-list li');
        assert.isNotNull(item);
        assert.notInclude(getComputedStyle(item, '::before').content, '•');
    });

    test('should allow adding the country after adding a city without changing country', async () => {
        element._region = 'styria';
        element._city = 'graz';
        await element.updateComplete;

        addButton.click();
        await element.updateComplete;

        assert.equal(element._country, 'AT');
        assert.equal(element._region, '');
        assert.equal(element._city, '');
        assert.isFalse(addButton.disabled);

        addButton.click();
        await element.updateComplete;

        assert.deepEqual(element.value, [
            {country: 'AT', region: 'styria', city: 'graz'},
            {country: 'AT', region: '', city: ''},
        ]);
        assert.isTrue(addButton.disabled);
    });

    test('should enable adding the same country again after removing it', async () => {
        addButton.click();
        await element.updateComplete;
        assert.isTrue(addButton.disabled);

        await element._removeLocation(0);
        assert.isFalse(addButton.disabled);

        addButton.click();
        await element.updateComplete;
        assert.deepEqual(element.value, [{country: 'AT', region: '', city: ''}]);
    });

    test('should disable exact duplicates but allow another city in the same region', async () => {
        element.value = [{country: 'AT', region: 'styria', city: 'graz'}];
        element._region = 'styria';
        element._city = 'graz';
        await element.updateComplete;

        assert.isTrue(addButton.disabled);
        element._addLocation();
        assert.lengthOf(element.value, 1);

        element._city = 'leoben';
        await element.updateComplete;
        assert.isFalse(addButton.disabled);

        addButton.click();
        await element.updateComplete;
        assert.deepEqual(element.value, [
            {country: 'AT', region: 'styria', city: 'graz'},
            {country: 'AT', region: 'styria', city: 'leoben'},
        ]);
    });

    test('should allow adding a different country after adding a country-only location', async () => {
        element._onCountryChange({detail: {value: 'DE'}});
        await element.updateComplete;
        addButton.click();
        await element.updateComplete;
        assert.isTrue(addButton.disabled);

        element._onCountryChange({detail: {value: 'FR'}});
        await element.updateComplete;
        assert.isFalse(addButton.disabled);

        addButton.click();
        await element.updateComplete;
        assert.deepEqual(element.value, [
            {country: 'DE', region: '', city: ''},
            {country: 'FR', region: '', city: ''},
        ]);
    });

    test('should prevent adding when the country is empty or the component is disabled', async () => {
        element._onCountryChange({detail: {value: ''}});
        await element.updateComplete;
        assert.isTrue(addButton.disabled);
        element._addLocation();
        assert.isEmpty(element.value);

        element._onCountryChange({detail: {value: 'AT'}});
        element.disabled = true;
        await element.updateComplete;
        assert.isTrue(addButton.disabled);
        element._addLocation();
        assert.isEmpty(element.value);

        element.disabled = false;
        await element.updateComplete;
        assert.isFalse(addButton.disabled);
    });
});

suite('careerProfileForm validation focus', () => {
    test('should focus the first invalid career profile field', async () => {
        const tagName = 'test-career-profile-edit-form-element';
        if (!customElements.get(tagName)) {
            customElements.define(tagName, CareerProfileEditFormElement);
        }

        const element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;

        assert.isTrue(element._focusFirstInvalidField());
        assert.equal(element.shadowRoot.activeElement?.getAttribute('name'), 'summary');
        element.remove();
    });
});

suite('career profile student studies', () => {
    const tagName = 'test-career-profile-edit-form-element';

    suiteSetup(() => {
        if (!customElements.get(tagName)) {
            customElements.define(tagName, CareerProfileEditFormElement);
        }
    });

    test('should align the study list with its field label', async () => {
        const element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;

        const field = document.createElement('div');
        field.className = 'profile-prefill-info';
        field.innerHTML =
            '<strong>Study fields</strong><ul class="study-program-list"><li>Telematik</li></ul>';
        element.shadowRoot.appendChild(field);
        const list = field.querySelector('.study-program-list');
        assert.equal(getComputedStyle(list).marginLeft, '0px');
        assert.equal(getComputedStyle(list).paddingLeft, '2px');
        assert.equal(getComputedStyle(list.firstElementChild).paddingLeft, '12px');
        element.remove();
    });

    test('should format multiple fetched studies for the saved profile', () => {
        const studies = [
            {key: 'UF 874', name: 'Telematik'},
            {name: '066 937 Software Engineering and Management (Masterstudium)'},
        ];

        assert.equal(
            formatCareerProfileStudies({studies}),
            'Telematik, 066 937 Software Engineering and Management (Masterstudium)',
        );
        assert.equal(
            formatCareerProfileStudies({studies}, 'de', true),
            'UF 874 - Telematik, 066 937 Software Engineering and Management (Masterstudium)',
        );
        assert.equal(getLocalizedStudentStudyLabel(studies[0]), 'UF 874 - Telematik');
    });

    test('should merge and format German and English study names', () => {
        const studies = mergeLocalizedStudentStudies(
            {
                studies: [
                    {key: 'bachelor', name: 'Informatik (Bachelorstudium)'},
                    {key: 'master', name: 'Softwareentwicklung (Masterstudium)'},
                ],
            },
            {
                studies: [
                    {key: 'bachelor', name: 'Computer Science (Bachelor programme)'},
                    {key: 'master', name: 'Software Engineering (Master programme)'},
                ],
            },
        );

        assert.deepEqual(studies, [
            {
                key: 'bachelor',
                name: 'Informatik (Bachelorstudium)',
                nameEn: 'Computer Science (Bachelor programme)',
            },
            {
                key: 'master',
                name: 'Softwareentwicklung (Masterstudium)',
                nameEn: 'Software Engineering (Master programme)',
            },
        ]);
        assert.equal(
            formatCareerProfileStudies({studies}, 'en'),
            'Computer Science (Bachelor programme), Software Engineering (Master programme)',
        );
    });

    test('should fetch German and English studies with Accept-Language', async () => {
        const element = document.createElement(tagName);
        const originalFetch = globalThis.fetch;
        const requestedLanguages = [];
        element.auth = {'user-id': 'student-1', token: 'token'};
        element.entryPointUrl = 'https://example.invalid';
        element.currentStudentStudies = [];
        globalThis.fetch = async (_url, options) => {
            const language = options.headers['Accept-Language'];
            requestedLanguages.push(language);
            return {
                ok: true,
                json: async () => ({
                    localData: {
                        email: language === 'de' ? 'student@example.com' : undefined,
                        studies: [
                            {
                                key: 'bachelor',
                                name:
                                    language === 'en'
                                        ? 'Computer Science (Bachelor programme)'
                                        : 'Informatik (Bachelorstudium)',
                            },
                        ],
                    },
                }),
            };
        };

        try {
            await element._prefillStudentData();
        } finally {
            globalThis.fetch = originalFetch;
        }

        assert.deepEqual(requestedLanguages, ['de', 'en']);
        assert.deepEqual(element._getDisplayStudies(), [
            {
                key: 'bachelor',
                name: 'Informatik (Bachelorstudium)',
                nameEn: 'Computer Science (Bachelor programme)',
            },
        ]);
    });

    test('should fetch English names when current studies only contain German names', async () => {
        const element = document.createElement(tagName);
        const originalFetch = globalThis.fetch;
        const requestedLanguages = [];
        element.lang = 'en';
        element.auth = {'user-id': 'student-1', token: 'token'};
        element.entryPointUrl = 'https://example.invalid';
        element.currentStudentStudies = [{key: 'UF 874', name: 'Telematik'}];
        globalThis.fetch = async (_url, options) => {
            const language = options.headers['Accept-Language'];
            requestedLanguages.push(language);
            return {
                ok: true,
                json: async () => ({
                    localData: {
                        email: language === 'de' ? 'student@example.com' : undefined,
                        studies: [
                            {
                                key: 'UF 874',
                                name: language === 'en' ? 'Telematics' : 'Telematik',
                            },
                        ],
                    },
                }),
            };
        };

        try {
            await element._prefillStudentData();
            document.body.appendChild(element);
            await element.updateComplete;
        } finally {
            globalThis.fetch = originalFetch;
        }

        const studyLabels = [...element.shadowRoot.querySelectorAll('.study-program-list li')].map(
            (study) => study.textContent.trim(),
        );
        assert.deepEqual(requestedLanguages, ['de', 'en']);
        assert.deepEqual(studyLabels, ['UF 874 - Telematics']);
        element.remove();
    });

    test('should display multiple fetched studies in the current language', async () => {
        const element = document.createElement(tagName);
        element.lang = 'de';
        element.currentStudentStudies = [
            {
                key: 'bachelor',
                name: 'Informatik (Bachelorstudium)',
                nameEn: 'Computer Science (Bachelor programme)',
            },
            {
                key: 'master',
                name: 'Softwareentwicklung (Masterstudium)',
                nameEn: 'Software Engineering (Master programme)',
            },
        ];
        document.body.appendChild(element);
        await element.updateComplete;

        const getStudyLabels = () =>
            [...element.shadowRoot.querySelectorAll('.study-program-list li')].map((study) =>
                study.textContent.trim(),
            );
        assert.deepEqual(getStudyLabels(), [
            'bachelor - Informatik (Bachelorstudium)',
            'master - Softwareentwicklung (Masterstudium)',
        ]);

        element.lang = 'en';
        await element.updateComplete;
        assert.deepEqual(getStudyLabels(), [
            'bachelor - Computer Science (Bachelor programme)',
            'master - Software Engineering (Master programme)',
        ]);
        assert.deepEqual(element._getDisplayStudies(), element.currentStudentStudies);
        element.remove();
    });

    test('should save German and English study names in the profile', async () => {
        const element = document.createElement(tagName);
        const originalFetch = globalThis.fetch;
        let requestBody;
        element.auth = {token: 'token'};
        element.entryPointUrl = 'https://example.invalid';
        element.currentStudentStudies = [
            {
                key: 'bachelor',
                name: 'Informatik (Bachelorstudium)',
                nameEn: 'Computer Science (Bachelor programme)',
            },
        ];
        document.body.appendChild(element);
        await element.updateComplete;
        element._summary = 'Profil';
        element._contactEmail = 'student@example.com';
        element._teaser = 'Deutscher Teaser';
        element._teaserEn = 'English teaser';
        globalThis.fetch = async (url, options) => {
            if (url.endsWith('/formalize/forms')) {
                requestBody = JSON.parse(options.body);
            }
            return {
                ok: true,
                json: async () => ({identifier: 'profile-1'}),
            };
        };

        try {
            await element.submit();
        } finally {
            globalThis.fetch = originalFetch;
            element.remove();
        }

        assert.deepEqual(requestBody.additionalData.studies, element.currentStudentStudies);
        assert.equal(requestBody.additionalData.studyProgram, 'Informatik (Bachelorstudium)');
        assert.equal(
            requestBody.additionalData.studyProgramEn,
            'Computer Science (Bachelor programme)',
        );
        assert.equal(requestBody.additionalData.teaser, 'Deutscher Teaser');
        assert.equal(requestBody.additionalData.teaserEn, 'English teaser');
        assert.notProperty(requestBody.additionalData, 'contactEmail');
        // No audience is preselected for new profiles
        assert.deepEqual(requestBody.additionalData.visibility, []);
    });

    test('should render the audience checkboxes and keep the stored audiences', async () => {
        const element = document.createElement(tagName);
        const originalFetch = globalThis.fetch;
        let requestBody;
        element.lang = 'en';
        element.auth = {token: 'token'};
        element.entryPointUrl = 'https://example.invalid';
        element.existingForm = {
            formId: 'profile-1',
            additionalData: {summary: 'Profile', visibility: [CAREER_PROFILE_AUDIENCES.COMPANIES]},
        };
        globalThis.fetch = async (_url, options) => {
            requestBody = JSON.parse(options.body);
            return {ok: true, json: async () => ({identifier: 'profile-1'})};
        };
        document.body.appendChild(element);
        await element.updateComplete;

        try {
            const field = element.shadowRoot.querySelector('dbp-enum-element[name="visibility"]');
            // Choosing no audience is allowed, the profile is then only visible for the student
            assert.isFalse(field.required);
            assert.isTrue(field.multiple);
            assert.equal(field.displayMode, 'list');
            assert.deepEqual(Object.keys(field.items), [
                CAREER_PROFILE_AUDIENCES.STAFF,
                CAREER_PROFILE_AUDIENCES.COMPANIES,
            ]);
            assert.deepEqual(field.value, [CAREER_PROFILE_AUDIENCES.COMPANIES]);
            assert.isNotNull(field.querySelector('[slot="description"]'));

            await element.submit();
        } finally {
            globalThis.fetch = originalFetch;
            element.remove();
        }

        assert.deepEqual(requestBody.additionalData.visibility, [
            CAREER_PROFILE_AUDIENCES.COMPANIES,
        ]);
    });

    test('should remove a stored contact email when updating a profile', async () => {
        const element = document.createElement(tagName);
        const originalFetch = globalThis.fetch;
        let requestBody;
        let requestMethod;
        element.auth = {token: 'token'};
        element.entryPointUrl = 'https://example.invalid';
        element.existingForm = {
            formId: 'profile-1',
            additionalData: {summary: 'Profile', contactEmail: 'legacy@example.com'},
        };
        globalThis.fetch = async (_url, options) => {
            requestMethod = options.method;
            requestBody = JSON.parse(options.body);
            return {
                ok: true,
                json: async () => ({identifier: 'profile-1'}),
            };
        };
        document.body.appendChild(element);
        await element.updateComplete;

        try {
            await element.submit();
        } finally {
            globalThis.fetch = originalFetch;
            element.remove();
        }

        assert.equal(requestMethod, 'PATCH');
        assert.isNull(requestBody.additionalData.contactEmail);
    });

    test('should add HTTPS to a profile website without a scheme', async () => {
        const element = document.createElement(tagName);
        const originalFetch = globalThis.fetch;
        let requestBody;
        element.lang = 'de';
        element._summary = 'Profil';
        element._contactEmail = 'student@example.com';
        element._website = 'example.invalid';
        element.auth = {token: 'token'};
        element.entryPointUrl = 'https://api.example.invalid';
        globalThis.fetch = async (_url, options) => {
            requestBody = JSON.parse(options.body);
            return {ok: true, json: async () => ({identifier: 'profile-1'})};
        };
        document.body.appendChild(element);
        await element.updateComplete;

        try {
            await element.submit();
        } finally {
            globalThis.fetch = originalFetch;
            element.remove();
        }

        assert.equal(requestBody.additionalData.website, 'https://example.invalid');
    });

    test('should expose the profile website as a URL input', async () => {
        const element = document.createElement(tagName);
        document.body.appendChild(element);
        await element.updateComplete;

        const websiteField = element.shadowRoot.querySelector('[name="website"]');
        await websiteField.updateComplete;
        assert.equal(websiteField.shadowRoot.querySelector('input').type, 'url');

        element.remove();
    });

    test('should require profile websites to have a domain and no spaces', () => {
        const element = document.createElement(tagName);
        element._summary = 'Profile';

        element._website = 'example';
        assert.isFalse(element._isFormValid);

        element._website = 'example .org';
        assert.isFalse(element._isFormValid);

        element._website = 'example.org';
        assert.isTrue(element._isFormValid);
    });

    test('should display an invalid website error in the field and notification', async () => {
        const element = document.createElement(tagName);
        let notificationDetail = null;
        const notificationHandler = (event) => {
            notificationDetail = event.detail;
            event.preventDefault();
        };
        element.lang = 'de';
        element._summary = 'Profil';
        element._contactEmail = 'student@example.com';
        document.body.appendChild(element);
        await element.updateComplete;
        element._website = 'ftp://example.org';
        const websiteField = element.shadowRoot.querySelector('[name="website"]');
        websiteField.value = element._website;
        window.addEventListener('dbp-notification-send', notificationHandler, {capture: true});

        try {
            assert.isNull(await element.submit());
        } finally {
            window.removeEventListener('dbp-notification-send', notificationHandler, {
                capture: true,
            });
        }

        await websiteField.updateComplete;
        assert.deepEqual(websiteField.errorMessages, [
            'Bitte geben Sie eine gültige Website-URL mit einem Domainnamen ein, zum Beispiel example.org.',
        ]);
        assert.equal(
            notificationDetail?.body,
            'Bitte geben Sie eine gültige Website-URL mit einem Domainnamen ein, zum Beispiel example.org.',
        );
        element.remove();
    });

    test('should preserve multiple saved studies when editing a profile', async () => {
        const element = document.createElement(tagName);
        element.currentStudentStudies = [
            {key: 'bachelor', name: 'Computer Science (Bachelorstudium)'},
            {key: 'master', name: 'Software Engineering and Management (Masterstudium)'},
            {key: 'doctoral', name: 'Computer Science (Doktoratsstudium)'},
        ];
        element.existingForm = {
            additionalData: {
                studies: [element.currentStudentStudies[0], element.currentStudentStudies[2]],
            },
        };
        document.body.appendChild(element);
        await element.updateComplete;

        assert.deepEqual(element._getDisplayStudies(), [
            element.currentStudentStudies[0],
            element.currentStudentStudies[2],
        ]);
        element.remove();
    });

    test('should clear saved profile values before creating another profile', async () => {
        const element = document.createElement(tagName);
        element.currentStudentStudies = [{key: 'bachelor', name: 'Computer Science'}];
        element.existingForm = {
            additionalData: {
                summary: 'Saved summary',
                teaser: 'Saved teaser',
                teaserEn: 'Saved English teaser',
                workLocations: [{country: 'AT', region: 'styria', city: 'graz'}],
            },
        };
        document.body.appendChild(element);
        await element.updateComplete;

        assert.equal(element._teaserEn, 'Saved English teaser');

        element.resetForCreate();

        assert.equal(element._summary, '');
        assert.equal(element._teaser, '');
        assert.equal(element._teaserEn, '');
        assert.deepEqual(element.workLocations, []);
        assert.deepEqual(element._getDisplayStudies(), element.currentStudentStudies);
        element.remove();
    });

    test('should limit the optional teasers to 100 characters without a validation error', async () => {
        const element = document.createElement(tagName);
        element.lang = 'en';
        document.body.appendChild(element);
        await element.updateComplete;
        const teaserField = element.shadowRoot.querySelector('[name="teaser"]');
        const textarea = teaserField.shadowRoot.querySelector('textarea');
        const teaserEnField = element.shadowRoot.querySelector('[name="teaserEn"]');
        const teaserEnTextarea = teaserEnField.shadowRoot.querySelector('textarea');

        textarea.value = 'a'.repeat(101);

        textarea.dispatchEvent(new Event('input', {bubbles: true, composed: true}));
        await element.updateComplete;
        await teaserField.updateComplete;

        assert.lengthOf(element._teaser, 100);
        assert.lengthOf(textarea.value, 100);
        assert.deepEqual(teaserField.errorMessages, []);

        teaserEnTextarea.value = 'b'.repeat(101);

        teaserEnTextarea.dispatchEvent(new Event('input', {bubbles: true, composed: true}));
        await element.updateComplete;
        await teaserEnField.updateComplete;

        assert.lengthOf(element._teaserEn, 100);
        assert.lengthOf(teaserEnTextarea.value, 100);
        assert.deepEqual(teaserEnField.errorMessages, []);
        element.remove();
    });

    test('should ignore another submit while profile creation is pending', async () => {
        const element = document.createElement(tagName);
        const originalFetch = globalThis.fetch;
        let createRequests = 0;
        let resolveCreate;
        element.auth = {token: 'token'};
        element.entryPointUrl = 'https://example.invalid';
        element._summary = 'Profile';
        element._contactEmail = 'student@example.com';
        globalThis.fetch = async (url) => {
            if (url.endsWith('/formalize/forms')) {
                createRequests += 1;
                return new Promise((resolve) => {
                    resolveCreate = resolve;
                });
            }
            return {ok: true};
        };
        document.body.appendChild(element);
        await element.updateComplete;

        try {
            const firstSubmit = element.submit();
            const secondSubmit = element.submit();
            assert.isNull(await secondSubmit);
            assert.equal(createRequests, 1);
            resolveCreate({ok: true, json: async () => ({identifier: 'profile-1'})});
            await firstSubmit;
        } finally {
            globalThis.fetch = originalFetch;
            element.remove();
        }
    });
});

suite('career profile visibility', () => {
    const {STAFF, COMPANIES} = CAREER_PROFILE_AUDIENCES;

    test('should treat profiles without a valid choice as visible for nobody', () => {
        assert.deepEqual(getCareerProfileAudiences({}), []);
        assert.deepEqual(getCareerProfileAudiences({visibility: 'everybody'}), []);
        assert.deepEqual(getCareerProfileAudiences({visibility: 'nobody'}), []);
        assert.deepEqual(getCareerProfileAudiences({visibility: ['unknown']}), []);
    });

    test('should normalize the stored audiences', () => {
        assert.deepEqual(getCareerProfileAudiences({visibility: [COMPANIES, STAFF, STAFF]}), [
            STAFF,
            COMPANIES,
        ]);
        // Values of the earlier single-choice field
        assert.deepEqual(getCareerProfileAudiences({visibility: 'staffOnly'}), [STAFF]);
        assert.deepEqual(getCareerProfileAudiences({visibility: 'staffAndCompanies'}), [
            STAFF,
            COMPANIES,
        ]);
    });

    test('should only show profiles to the audiences chosen by the student', () => {
        const nobody = {visibility: []};
        const staff = {visibility: [STAFF]};
        const companies = {visibility: [COMPANIES]};
        const both = {visibility: [STAFF, COMPANIES]};

        const internal = {internal: true};
        const external = {external: true};
        const allReaders = {internal: true, external: true};
        const noReader = {};

        for (const readers of [internal, external, allReaders, noReader]) {
            assert.isFalse(isCareerProfileVisibleFor(nobody, readers));
            assert.isFalse(isCareerProfileVisibleFor({}, readers));
            assert.isFalse(isCareerProfileVisibleFor(both, noReader));
        }
        assert.isTrue(isCareerProfileVisibleFor(staff, internal));
        assert.isFalse(isCareerProfileVisibleFor(staff, external));
        assert.isFalse(isCareerProfileVisibleFor(companies, internal));
        assert.isTrue(isCareerProfileVisibleFor(companies, external));
        assert.isTrue(isCareerProfileVisibleFor(both, internal));
        assert.isTrue(isCareerProfileVisibleFor(both, external));
        assert.isTrue(isCareerProfileVisibleFor(staff, allReaders));
        assert.isTrue(isCareerProfileVisibleFor(companies, allReaders));
    });

    test('should describe the chosen audiences', () => {
        const t = (key) => key;
        assert.equal(
            getCareerProfileVisibilityLabel({visibility: []}, t),
            'career-profile-form.visibility-nobody',
        );
        assert.equal(
            getCareerProfileVisibilityLabel({visibility: [STAFF, COMPANIES]}, t),
            'career-profile-form.visibility-staff, career-profile-form.visibility-companies',
        );
    });
});

suite('dbp-bulletin-browse-career-profiles privacy', () => {
    test('should filter the profiles by the audiences chosen by the student', () => {
        const {STAFF, COMPANIES} = CAREER_PROFILE_AUDIENCES;
        const element = document.createElement('dbp-bulletin-browse-career-profiles');
        element._allProfiles = [
            {identifier: 'legacy', additionalData: {}},
            {identifier: 'nobody', additionalData: {visibility: []}},
            {identifier: 'staff', additionalData: {visibility: [STAFF]}},
            {identifier: 'companies', additionalData: {visibility: [COMPANIES]}},
            {identifier: 'both', additionalData: {visibility: [STAFF, COMPANIES]}},
        ];

        const getVisibleProfiles = (roles) => {
            element.auth = {token: 'token', 'user-id': 'user', _roles: roles};
            element._applyProfileVisibility();
            return element._profiles.map(({identifier}) => identifier);
        };

        assert.deepEqual(getVisibleProfiles([]), []);
        assert.deepEqual(getVisibleProfiles(['ROLE_BULLETIN_EXTERNAL_CAREER_PROFILE_READER']), [
            'companies',
            'both',
        ]);
        assert.deepEqual(getVisibleProfiles(['ROLE_BULLETIN_INTERNAL_CAREER_PROFILE_READER']), [
            'staff',
            'both',
        ]);
        assert.deepEqual(
            getVisibleProfiles([
                'ROLE_BULLETIN_INTERNAL_CAREER_PROFILE_READER',
                'ROLE_BULLETIN_EXTERNAL_CAREER_PROFILE_READER',
            ]),
            ['staff', 'companies', 'both'],
        );
    });

    test('should discard legacy profile contact emails', () => {
        const element = document.createElement('dbp-bulletin-browse-career-profiles');
        const profile = element._mapProfile({
            identifier: 'profile-1',
            additionalData: {
                summary: 'Profile',
                contactEmail: 'legacy@example.com',
            },
        });

        assert.deepEqual(profile.additionalData, {summary: 'Profile'});
    });
});

suite('dbp-bulletin-browse-career-profiles table', () => {
    test('should naturally sort candidate aliases containing numbers', () => {
        const element = document.createElement('dbp-bulletin-browse-career-profiles');
        const aliasColumn = element._getTableOptions().columns.find(({field}) => field === 'alias');

        assert.equal(aliasColumn.sorter, 'alphanum');
    });
});

suite('career profile multiline lists', () => {
    const profile = {
        identifier: 'profile-1',
        additionalData: {
            summary: 'Profile',
            furtherQualifications: '  Degree one\r\n\r\n Degree two  ',
            furtherQualificationsEn: 'English degree',
            personalInterests: '  Music\n\n Sports  ',
            personalInterestsEn: '',
        },
    };

    test('should render qualifications and interests as lists in both profile views', () => {
        for (const tagName of [
            'dbp-bulletin-career-profile',
            'dbp-bulletin-browse-career-profiles',
        ]) {
            const element = document.createElement(tagName);
            element.lang = 'de';
            const detail = document.createElement('div');
            render(element._renderProfileDetail(profile), detail);
            const getItems = (label) => {
                const heading = [...detail.querySelectorAll('h3, dt')].find(
                    (node) => node.textContent.trim() === label,
                );
                const next = heading.nextElementSibling;
                const list = next.matches('ul') ? next : next.querySelector('ul');
                return [...list.querySelectorAll('li')].map((item) => item.textContent.trim());
            };

            assert.deepEqual(
                getItems(element._i18n.t('career-profile-form.field-qualification-view-mode')),
                ['Degree one', 'Degree two'],
            );
            assert.deepEqual(
                getItems(element._i18n.t('career-profile-form.field-personal-interests')),
                ['Music', 'Sports'],
            );

            element.lang = 'en';
            assert.deepEqual(
                element._localizedList(profile, 'furtherQualifications', 'furtherQualificationsEn'),
                ['English degree'],
            );
            assert.deepEqual(
                element._localizedList(profile, 'personalInterests', 'personalInterestsEn'),
                ['Music', 'Sports'],
            );
        }
    });

    test('should show list items in the own profile card and separated table cells', () => {
        const owner = document.createElement('dbp-bulletin-career-profile');
        const card = document.createElement('div');
        render(owner._renderProfileCard(profile), card);
        const lists = [...card.querySelectorAll('.profile-card dd .bulletpoints-list')].map(
            (list) => [...list.querySelectorAll('li')].map((item) => item.textContent.trim()),
        );
        assert.includeDeepMembers(lists, [
            ['Degree one', 'Degree two'],
            ['Music', 'Sports'],
        ]);

        const browser = document.createElement('dbp-bulletin-browse-career-profiles');
        browser._profiles = [profile];
        const [row] = browser._getTableData();
        assert.equal(row.furtherQualifications, 'Degree one; Degree two');
        assert.equal(row.personalInterests, 'Music; Sports');
    });
});

suite('list markers', () => {
    test('should replace native list markers with a filled dot in profile and job views', async () => {
        for (const tagName of [
            'dbp-bulletin-career-profile',
            'dbp-bulletin-browse-career-profiles',
            'dbp-bulletin-job-offer-detail',
        ]) {
            const element = document.createElement(tagName);
            document.body.appendChild(element);
            await element.updateComplete;

            const list = document.createElement('ul');
            list.innerHTML = '<li>List item</li>';
            element.shadowRoot.appendChild(list);
            const item = list.firstElementChild;
            assert.equal(getComputedStyle(list).paddingLeft, '2px');
            assert.equal(getComputedStyle(item).listStyleType, 'none');
            assert.equal(getComputedStyle(item).paddingLeft, '12px');
            assert.include(getComputedStyle(item, '::before').content, '•');
            assert.equal(getComputedStyle(item, '::before').position, 'absolute');

            const tags = document.createElement('ul');
            tags.className = 'tag-list';
            tags.innerHTML = '<li class="tag">Tag</li>';
            element.shadowRoot.appendChild(tags);
            assert.notInclude(getComputedStyle(tags.firstElementChild, '::before').content, '•');
            element.remove();
        }
    });
});

suite('dbp-bulletin-career-profile routing', () => {
    let node;

    suiteSetup(async () => {
        node = document.createElement('dbp-bulletin-career-profile');
        document.body.appendChild(node);
        await node.updateComplete;
    });

    suiteTeardown(() => {
        node.remove();
    });

    test('should show job categories only when the profile has a selection', async () => {
        node.auth = {token: 'token', 'user-id': 'me', person_id: 'me'};
        node._profilesLoaded = true;
        node.routingUrl = '/';

        const categoryLabel = node._i18n.t('career-profile-form.field-job-category');
        const getCategoryRow = () =>
            [...node.shadowRoot.querySelectorAll('.profile-card dt')].find(
                (heading) => heading.textContent.trim() === categoryLabel,
            );

        for (const jobCategory of [undefined, [], ['']]) {
            node._profiles = [
                {
                    identifier: 'own-profile',
                    additionalData: {studentCreatorId: 'me', jobCategory},
                },
            ];
            await node.updateComplete;
            assert.isUndefined(getCategoryRow());
        }

        node._profiles = [
            {
                identifier: 'own-profile',
                additionalData: {
                    studentCreatorId: 'me',
                    jobCategory: ['internship', 'fulltime'],
                },
            },
        ];
        await node.updateComplete;
        assert.include(
            getCategoryRow().nextElementSibling.textContent,
            node._i18n.t('manage-job-offers.job-category-internship'),
        );
        assert.include(
            getCategoryRow().nextElementSibling.textContent,
            node._i18n.t('manage-job-offers.job-category-fulltime'),
        );
    });

    test('should render profile card labels without colons', async () => {
        node.auth = {token: 'token', 'user-id': 'me', person_id: 'me'};
        node._profilesLoaded = true;
        node.routingUrl = '/';
        node._profiles = [
            {
                identifier: 'own-profile',
                additionalData: {
                    studentCreatorId: 'me',
                    furtherQualifications: 'Degree',
                    personalInterests: 'Music',
                    website: 'https://example.com',
                },
            },
        ];
        await node.updateComplete;

        const labels = [...node.shadowRoot.querySelectorAll('.profile-card dt')].map((label) =>
            label.textContent.trim(),
        );
        assert.include(labels, node._i18n.t('career-profile-form.field-visibility-view-mode'));
        assert.include(labels, node._i18n.t('career-profile-form.field-qualification-view-mode'));
        assert.include(labels, node._i18n.t('career-profile-form.field-personal-interests'));
        assert.include(labels, node._i18n.t('career-profile-form.field-website'));
        assert.isFalse(labels.some((label) => label.endsWith(':')));
    });

    test('should switch between the overview, the profile detail and the submissions view', async () => {
        node.auth = {token: 'token', 'user-id': 'me', person_id: 'me'};
        node._profilesLoaded = true;
        node._profiles = [
            {
                identifier: 'abc',
                formName: 'Test profile',
                additionalData: {studentCreatorId: 'me', teaser: 'profile-teaser-text'},
            },
        ];
        await node.updateComplete;

        node.routingUrl = 'profile/abc';
        await node.updateComplete;
        await node.updateComplete;
        assert.isNotNull(node.shadowRoot.querySelector('.profile-detail'));

        node.routingUrl = 'submissions';
        await node.updateComplete;
        await node.updateComplete;
        assert.isNull(node.shadowRoot.querySelector('.profile-detail'));
        assert.isNotNull(node.shadowRoot.querySelector('.submissions-view'));

        // The back navigation of the submissions view leads to the profile overview
        node.routingUrl = '/';
        await node.updateComplete;
        await node.updateComplete;
        assert.isNull(node.shadowRoot.querySelector('.submissions-view'));
        assert.isNotNull(node.shadowRoot.querySelector('.profile-list'));
    });

    test('should not resolve the submissions route to another student profile', async () => {
        node.auth = {token: 'token', 'user-id': 'me', person_id: 'me'};
        node._profilesLoaded = true;
        node._profiles = [
            {
                identifier: 'other-profile',
                formName: 'Other profile',
                additionalData: {studentCreatorId: 'someone-else'},
            },
        ];
        node.routingUrl = 'submissions';
        await node.updateComplete;
        await node.updateComplete;

        assert.isNull(node._selectedProfile);
        assert.isNull(node.shadowRoot.querySelector('.submissions-view'));
        assert.isNotNull(node.shadowRoot.querySelector('.profile-list'));
    });

    test('should resolve a direct submissions route after profiles load', async () => {
        node.auth = {token: 'token', 'user-id': 'me', person_id: 'me'};
        node._profilesLoaded = false;
        node._profiles = [];
        node.routingUrl = 'submissions';
        await node.updateComplete;

        node._profiles = [
            {
                identifier: 'own-profile',
                formName: 'Own profile',
                additionalData: {studentCreatorId: 'me'},
            },
        ];
        node._profilesLoaded = true;
        node._handleRoutingUrlChange();
        await node.updateComplete;

        assert.equal(node._selectedProfile.identifier, 'own-profile');
        assert.isNotNull(node.shadowRoot.querySelector('.submissions-view'));
    });
});
