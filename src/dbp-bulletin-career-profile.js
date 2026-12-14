import {css, html} from 'lit';
import {ScopedElementsMixin} from '@dbp-toolkit/common/src/scoped/ScopedElementsMixin.js';
import {
    Button,
    Icon,
    MiniSpinner,
    sendNotification,
    DBPLoginRequiredWarning,
} from '@dbp-toolkit/common';
import {Modal} from '@dbp-toolkit/common/src/modal.js';
import {Notification} from '@dbp-toolkit/notification';
import * as commonStyles from '@dbp-toolkit/common/src/styles.js';
import * as commonUtils from '@dbp-toolkit/common/utils';
import {setOverridesByGlobalCache} from '@dbp-toolkit/common/i18next.js';
import DBPBulletinLitElement from './dbp-bulletin-lit-element.js';
import {listMarkerStyles} from './modules/listMarkerStyles.js';
import CareerProfileModule, {
    CareerProfileEditFormElement,
    CareerProfileInterestFormElement,
    getCareerProfileFieldLabels,
    getCareerProfileVisibilityLabel,
    getLocalizedStudentStudyLabel,
    mergeLocalizedStudentStudies,
    normalizeCareerProfileSelectValues,
    normalizeStudentStudies,
} from './modules/careerProfileForm.js';
import {getWorkLocationLabels, normalizeWorkLocations} from './modules/workLocationsElement.js';
import {getJobCategoryLabel} from './modules/jobOfferForm.js';

/**
 * @typedef {{localData?: object}} PersonData
 */

class CareerProfileActivity extends ScopedElementsMixin(DBPBulletinLitElement) {
    static get scopedElements() {
        return {
            'dbp-button': Button,
            'dbp-icon': Icon,
            'dbp-mini-spinner': MiniSpinner,
            'dbp-modal': Modal,
            'dbp-notification': Notification,
            'dbp-career-profile-edit-form': CareerProfileEditFormElement,
            'dbp-career-profile-interest-form': CareerProfileInterestFormElement,
            'dbp-login-required-warning': DBPLoginRequiredWarning,
        };
    }

    constructor() {
        super();
        this.langDir = '';
        this._profiles = [];
        this._selectedProfile = null;
        this._submissions = [];
        this._loadingProfiles = false;
        this._loadingSubmissions = false;
        this._loadError = false;
        this._submissionsLoadError = false;
        this._editDialogProfile = null;
        this._deleteDialogProfile = null;
        this._isDeletingProfile = false;
        this._profilesLoaded = false;
        this._currentStudentStudies = [];
        this._currentStudentStudiesUserId = '';
        this._loadingCurrentStudentStudies = false;
        this._currentStudentStudiesPromise = null;
        this._isSubmitting = false;
    }

    static get properties() {
        return {
            ...super.properties,
            langDir: {type: String, attribute: 'lang-dir'},
            _profiles: {state: true},
            _selectedProfile: {state: true},
            _submissions: {state: true},
            _loadingProfiles: {state: true},
            _loadingSubmissions: {state: true},
            _loadError: {state: true},
            _submissionsLoadError: {state: true},
            _editDialogProfile: {state: true},
            _deleteDialogProfile: {state: true},
            _isDeletingProfile: {state: true},
            _currentStudentStudies: {state: true},
            _loadingCurrentStudentStudies: {state: true},
            _isSubmitting: {state: true},
        };
    }

    initialize() {
        void this._fetchProfiles();
        void this._fetchCurrentStudentStudies();
    }

    update(changedProperties) {
        // Apply the translation overrides of the app, e.g. for the name of the university
        if ((changedProperties.has('lang') || changedProperties.has('langDir')) && this.langDir) {
            void setOverridesByGlobalCache(this._i18n, this);
        }

        super.update(changedProperties);

        if (changedProperties.has('routingUrl')) {
            this._handleRoutingUrlChange();
        }

        if (changedProperties.has('auth') && this.auth?.token) {
            const oldAuth = changedProperties.get('auth');
            const userChanged = oldAuth?.['user-id'] !== this.auth?.['user-id'];

            // Token refreshes update auth.token without changing the user. Do not reload the
            // list in that case, otherwise the activity flashes a loading spinner periodically.
            if (!this._profilesLoaded || userChanged) {
                void this._fetchProfiles();
            }
        }

        if (changedProperties.has('auth') || changedProperties.has('entryPointUrl')) {
            void this._fetchCurrentStudentStudies();
        }
    }

    loginCallback() {
        if (!this._profilesLoaded && this.auth?.token) {
            void this._fetchProfiles();
        }

        void this._fetchCurrentStudentStudies();
    }

    async _fetchCurrentStudentStudies() {
        const userId = this.auth?.['user-id'];
        if (this._loadingCurrentStudentStudies) {
            return this._currentStudentStudiesPromise;
        }

        if (
            !userId ||
            !this.auth?.token ||
            !this.entryPointUrl ||
            this._currentStudentStudiesUserId === userId
        ) {
            return;
        }

        this._loadingCurrentStudentStudies = true;
        this._currentStudentStudiesPromise = (async () => {
            try {
                const url = `${this.entryPointUrl}/base/people/${encodeURIComponent(
                    userId,
                )}?includeLocal=${encodeURIComponent('studies')}`;
                const [germanResponse, englishResponse] = await Promise.all(
                    ['de', 'en'].map((language) =>
                        fetch(url, {
                            headers: {
                                'Content-Type': 'application/ld+json',
                                Authorization: `Bearer ${this.auth?.token}`,
                                'Accept-Language': language,
                            },
                        }),
                    ),
                );
                if (!germanResponse.ok && !englishResponse.ok) {
                    return;
                }

                const [germanPerson, englishPerson] = /** @type {[PersonData, PersonData]} */ (
                    await Promise.all([
                        germanResponse.ok ? germanResponse.json() : {},
                        englishResponse.ok ? englishResponse.json() : {},
                    ])
                );
                this._currentStudentStudies = mergeLocalizedStudentStudies(
                    germanPerson?.localData ?? {},
                    englishPerson?.localData ?? {},
                );
                this._currentStudentStudiesUserId = userId;
            } catch (error) {
                console.error('Error loading student studies:', error);
            } finally {
                this._loadingCurrentStudentStudies = false;
                this._currentStudentStudiesPromise = null;
            }
        })();

        return this._currentStudentStudiesPromise;
    }

    async _fetchProfiles() {
        if (this._loadingProfiles) {
            return;
        }

        if (!this.auth?.token || !this.entryPointUrl) {
            return;
        }

        this._loadingProfiles = true;
        this._loadError = false;

        // Career profiles are stored as Formalize forms and grouped by their frontend key.
        const frontendKey = new CareerProfileModule().getFormFrontendKey();
        const url =
            this.entryPointUrl +
            '/formalize/forms?perPage=9999&whereFrontendKeyIn[]=' +
            encodeURIComponent(frontendKey);

        try {
            const response = await fetch(url, {
                headers: {
                    'Content-Type': 'application/ld+json',
                    Authorization: 'Bearer ' + this.auth.token,
                },
            });

            if (!response.ok) {
                this._loadError = true;
                return;
            }

            const data = await response.json();
            this._profiles = (data['hydra:member'] ?? []).map((form) => this._mapProfile(form));
            this._profilesLoaded = true;
            this._handleRoutingUrlChange();
        } catch (error) {
            console.error('Error loading career profiles:', error);
            this._loadError = true;
        } finally {
            this._loadingProfiles = false;
        }
    }

    _mapProfile(form) {
        const additionalData = form.additionalData ?? {};
        return {
            identifier: form.identifier,
            formId: form.identifier,
            formName: this._getLocalizedName(form.localizedNames) || form.name || '',
            localizedNames: form.localizedNames ?? [],
            additionalData,
            dataFeedSchema: form.dataFeedSchema ?? '',
        };
    }

    _getLocalizedName(localizedNames) {
        if (!Array.isArray(localizedNames) || localizedNames.length === 0) {
            return '';
        }
        const match = localizedNames.find((name) => name.languageTag === this.lang);
        return (match ?? localizedNames[0]).name ?? '';
    }

    _isOwnProfile(profile) {
        const data = profile?.additionalData ?? {};
        // Ownership is stored when the student creates the profile form.
        // The backend still needs to enforce the same rule for real access control.
        return Boolean(
            (data.studentCreatorId && data.studentCreatorId === this.auth?.['user-id']) ||
            (data.studentPersonIdentifier && data.studentPersonIdentifier === this.auth?.person_id),
        );
    }

    _getOwnProfiles() {
        return this._profiles.filter((profile) => this._isOwnProfile(profile));
    }

    _handleRoutingUrlChange() {
        const {pathSegments} = this.getRoutingData();
        // Supported routes are: /, profile/<id>, and submissions.
        if (pathSegments[0] === 'submissions') {
            const profile = this._getOwnProfiles()[0] ?? null;
            this._selectedProfile = profile;
            this._submissions = [];

            if (profile) {
                void this._fetchSubmissions(profile.identifier);
            } else if (this._profilesLoaded) {
                this._backToOverview();
            }
            return;
        }

        const profileId = pathSegments[0] === 'profile' ? pathSegments[1] : '';

        if (!profileId) {
            this._selectedProfile = null;
            this._submissions = [];
            return;
        }

        const profile = this._profiles.find((item) => item.identifier === profileId) ?? null;
        if (profile && !this._isOwnProfile(profile)) {
            this._selectedProfile = null;
            this._submissions = [];
            this._backToOverview();
            return;
        }

        this._selectedProfile = profile;

        this._submissions = [];
    }

    async _fetchSubmissions(formIdentifier) {
        if (!formIdentifier || !this.auth?.token || !this.entryPointUrl) {
            return;
        }

        this._loadingSubmissions = true;
        this._submissionsLoadError = false;

        try {
            const response = await fetch(
                `${this.entryPointUrl}/formalize/submissions?formIdentifier=${encodeURIComponent(
                    formIdentifier,
                )}&perPage=9999`,
                {
                    headers: {
                        'Content-Type': 'application/ld+json',
                        Authorization: 'Bearer ' + this.auth.token,
                    },
                },
            );

            if (!response.ok) {
                this._submissionsLoadError = true;
                return;
            }

            const data = await response.json();
            // Formalize stores custom submission values as a JSON string in dataFeedElement.
            this._submissions = (data['hydra:member'] ?? []).map((submission) => ({
                identifier: submission.identifier,
                createdAt: submission.dateCreated ?? submission.createdAt ?? '',
                data: this._parseSubmissionData(submission),
            }));
        } catch (error) {
            console.error('Error loading career profile submissions:', error);
            this._submissionsLoadError = true;
        } finally {
            this._loadingSubmissions = false;
        }
    }

    _parseSubmissionData(submission) {
        try {
            return JSON.parse(submission.dataFeedElement || '{}');
        } catch {
            return {};
        }
    }

    _openProfile(profile) {
        this.sendSetPropertyEvent('routing-url', `profile/${profile.identifier}`, true);
    }

    _openSubmissions(profile) {
        if (!this._isOwnProfile(profile)) {
            return;
        }

        this.sendSetPropertyEvent('routing-url', 'submissions', true);
    }

    _backToOverview() {
        this.sendSetPropertyEvent('routing-url', '/', true);
    }

    async _openEditDialog(profile = null) {
        if (profile && !this._isOwnProfile(profile)) {
            return;
        }

        if (!profile && this._getOwnProfiles().length > 0) {
            sendNotification({
                summary: this._i18n.t('career-profile.one-profile-title'),
                body: this._i18n.t('career-profile.one-profile-body'),
                type: 'warning',
                timeout: 5,
            });
            return;
        }

        await this._fetchCurrentStudentStudies();
        this._editDialogProfile = profile;
        await this.updateComplete;
        if (!profile) {
            this._('#career-profile-edit-form')?.resetForCreate();
        }
        this._('#career-profile-edit-modal')?.open();
    }

    async _handleProfileSaved() {
        this._('#career-profile-edit-modal')?.close();
        await this._fetchProfiles();
    }

    _openDeleteDialog(profile) {
        if (!this._isOwnProfile(profile)) {
            return;
        }

        this._deleteDialogProfile = profile;
        void this.updateComplete.then(() => this._('#career-profile-delete-modal')?.open());
    }

    async _deleteProfile() {
        const profile = this._deleteDialogProfile;
        if (!profile || !this._isOwnProfile(profile) || !this.entryPointUrl || !this.auth?.token) {
            return;
        }

        this._isDeletingProfile = true;

        try {
            // Deleting the Formalize form also removes the career profile represented by it.
            const response = await fetch(
                `${this.entryPointUrl}/formalize/forms/${profile.identifier}`,
                {
                    method: 'DELETE',
                    headers: {
                        Authorization: `Bearer ${this.auth.token}`,
                    },
                },
            );

            if (!response.ok) {
                const errorBody = await response.json().catch(() => ({}));
                throw new Error(
                    errorBody.description ||
                        errorBody['hydra:description'] ||
                        this._i18n.t('career-profile.delete-error'),
                );
            }

            sendNotification({
                summary: this._i18n.t('career-profile.delete-success-title'),
                body: this._i18n.t('career-profile.delete-success-body'),
                type: 'success',
                timeout: 5,
            });

            this._('#career-profile-delete-modal')?.close();
            this._deleteDialogProfile = null;
            this._selectedProfile = null;
            this._submissions = [];
            this.sendSetPropertyEvent('routing-url', '/', true);
            await this._fetchProfiles();
        } catch (error) {
            console.error('Error deleting career profile:', error);
            sendNotification({
                summary: this._i18n.t('career-profile.delete-error-title'),
                body: error.message || this._i18n.t('career-profile.delete-error'),
                type: 'danger',
                timeout: 0,
            });
        } finally {
            this._isDeletingProfile = false;
        }
    }

    _localized(profile, primaryKey, englishKey) {
        const data = profile?.additionalData ?? {};
        return this.lang === 'en' && data[englishKey] ? data[englishKey] : data[primaryKey] || '';
    }

    _localizedList(profile, primaryKey, englishKey) {
        const data = profile?.additionalData ?? {};

        const normalize = (value) =>
            (Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\r?\n/) : [])
                .map((item) => item.trim())
                .filter(Boolean);

        const english = normalize(data[englishKey]);

        return this.lang === 'en' && english.length > 0 ? english : normalize(data[primaryKey]);
    }

    /**
     * Renders a list of items. The explicit list roles are required because some of these lists
     * are styled with "list-style: none", which removes the implicit list semantics in some
     * browsers.
     * @param {Array} items
     * @param {string} itemClass Optional CSS class for the list items
     * @returns {object|string}
     */
    _renderList(items, itemClass = '') {
        if (!Array.isArray(items) || items.length === 0) {
            return '';
        }

        return html`
            <ul class="${itemClass ? 'tag-list' : ''}" role="list">
                ${items.map(
                    (item) => html`
                        <li class="${itemClass}" role="listitem">${item}</li>
                    `,
                )}
            </ul>
        `;
    }

    _getProfileStudies(profile) {
        const data = profile?.additionalData ?? {};
        const savedStudies = Array.isArray(data.studies) ? normalizeStudentStudies(data) : [];
        if (savedStudies.length > 0) {
            return savedStudies;
        }

        if (this._isOwnProfile(profile) && this._currentStudentStudies.length > 0) {
            return this._currentStudentStudies;
        }

        return normalizeStudentStudies(data);
    }

    _renderStudies(profile) {
        const studies = this._getProfileStudies(profile);
        if (studies.length === 0) {
            return '';
        }

        return this._renderList(
            studies.map((study) => getLocalizedStudentStudyLabel(study, this.lang)),
        );
    }

    _renderStudiesMeta(profile) {
        const studies = this._getProfileStudies(profile);
        if (studies.length === 0) {
            return '';
        }

        return html`
            <dt>${this._i18n.t('career-profile-form.field-study-program')}</dt>
            <dd class="studyProgram-list">
                ${this._renderList(
                    studies.map((study) => getLocalizedStudentStudyLabel(study, this.lang)),
                    'tag',
                )}
            </dd>
        `;
    }

    _renderStudiesSection(profile) {
        const studies = this._getProfileStudies(profile);
        if (studies.length === 0 && !this._loadingCurrentStudentStudies) {
            return '';
        }

        return html`
            <section class="profile-studies">
                <h3>${this._i18n.t('career-profile-form.field-study-program')}</h3>
                ${
                    studies.length
                        ? this._renderStudies(profile)
                        : html`
                              <dbp-mini-spinner
                                  text="${this._i18n.t('loading-message')}"></dbp-mini-spinner>
                          `
                }
            </section>
        `;
    }

    _renderWorkLocations(profile) {
        const labels = getWorkLocationLabels(
            normalizeWorkLocations(profile?.additionalData?.workLocations),
            (key, opts) => this._i18n.t(key, opts),
            this.lang,
        );
        if (labels.length === 0) {
            return '';
        }

        return this._renderList(labels);
    }

    _renderProfileSelectSection(profile, labelKey, values, getLabels) {
        const labels = getLabels(values, (key, opts) => this._i18n.t(key, opts));
        if (labels.length === 0) {
            return '';
        }

        return html`
            <section>
                <h3>${this._i18n.t(labelKey)}</h3>
                ${this._renderList(labels)}
            </section>
        `;
    }

    _getLanguages(profile) {
        const items = this._localizedList(profile, 'languages', 'languagesEn');
        return this._renderBulletpointList(items);
    }
    _getSkills(profile) {
        const items = this._localizedList(profile, 'skills', 'skillsEn');
        return this._renderBulletpointList(items);
    }
    _getPreviousExperience(profile) {
        const items = this._localizedList(profile, 'previousExperience', 'previousExperienceEn');
        return this._renderBulletpointList(items);
    }
    _renderBulletpointList(items) {
        if (!Array.isArray(items) || items.length === 0) {
            return '';
        }

        return html`
            <ul class="bulletpoints-list" role="list">
                ${items.map(
                    (item) => html`
                        <li>${item}</li>
                    `,
                )}
            </ul>
        `;
    }
    _getFields(profile) {
        const data = profile?.additionalData ?? {};

        const t = (key, opts) => this._i18n.t(key, opts);
        const items = getCareerProfileFieldLabels(data.fields, t);

        if (!Array.isArray(items) || items.length === 0) {
            return '';
        }

        return html`
            <ul
                class="field-list tag-list"
                role="list"
                aria-label="${t('career-profile-form.field-fields')}">
                ${items.map(
                    (item) => html`
                        <li class="tag" role="listitem">${item}</li>
                    `,
                )}
            </ul>
        `;
    }

    _renderWorkLocationList(labels) {
        if (!labels.length) {
            return '';
        }

        return html`
            <ul
                class="work-location-list tag-list"
                role="list"
                aria-label="${this._i18n.t('career-profile-form.field-preferred-work-location')}">
                ${labels.map(
                    (label) => html`
                        <li class="work-location-list-item" role="listitem">${label}</li>
                    `,
                )}
            </ul>
        `;
    }
    formatDate(isoDate) {
        const [year, month, day] = isoDate.split('-');
        return `${day}.${month}.${year}`;
    }
    _renderProfileCard(profile) {
        const t = (key, opts) => /** @type {string} */ (this._i18n.t(key, opts));
        const isOwnProfile = this._isOwnProfile(profile);
        const data = profile.additionalData ?? {};
        const workLocationLabels = getWorkLocationLabels(
            normalizeWorkLocations(data.workLocations),
            (key, opts) => this._i18n.t(key, opts),
            this.lang,
        );
        const summary = this._localized(profile, 'summary', 'summaryEn');
        const teaser = this._localized(profile, 'teaser', 'teaserEn');
        const personalInterests = this._localizedList(
            profile,
            'personalInterests',
            'personalInterestsEn',
        );
        const qualification = this._localizedList(
            profile,
            'furtherQualifications',
            'furtherQualificationsEn',
        );
        const previousExperience = this._getPreviousExperience(profile);
        const jobCategoryLabels = normalizeCareerProfileSelectValues(data.jobCategory).map(
            (category) => getJobCategoryLabel(category, t),
        );

        return html`
            <div class="profile-card">
                <div class="profile-card-header">
                    <h2>${this._i18n.t('career-profile.own-profile-title')}</h2>
                    <div class="profile-card-actions">
                        <!-- ><button
                        class="button is-secondary"
                        type="button"
                        @click="${() => this._openProfile(profile)}">
                        <dbp-icon name="magnifier" aria-hidden="true"></dbp-icon>
                        ${this._i18n.t('career-profile.view-profile')}
                    </button>-->
                        ${
                            isOwnProfile
                                ? html`
                                      <button
                                          class="button is-secondar"
                                          type="button"
                                          @click="${() => this._openEditDialog(profile)}">
                                          <dbp-icon name="pencil" aria-hidden="true"></dbp-icon>
                                          <span class="button-label">
                                              ${this._i18n.t('career-profile.edit-profile')}
                                          </span>
                                      </button>

                                      <button
                                          class="button is-secondary btn-delete"
                                          type="button"
                                          @click="${() => this._openDeleteDialog(profile)}">
                                          <dbp-icon name="trash" aria-hidden="true"></dbp-icon>
                                          <span class="button-label">
                                              ${this._i18n.t('career-profile.delete-profile')}
                                          </span>
                                      </button>

                                      <button
                                          class="button is-primary"
                                          type="button"
                                          @click="${() => this._openSubmissions(profile)}">
                                          <dbp-icon name="list" aria-hidden="true"></dbp-icon>
                                          <span>
                                              ${this._i18n.t('career-profile.view-submissions')}
                                          </span>
                                      </button>
                                  `
                                : ''
                        }
                    </div>
                </div>
                <div class="career-profile-wrapper">
                    ${
                        teaser
                            ? html`
                                  <p class="student-teaser">${teaser}</p>
                              `
                            : ''
                    }
                    ${
                        summary
                            ? html`
                                  <p>${summary}</p>
                              `
                            : ''
                    }
                    <dl>
                        <dt>${t('career-profile-form.field-visibility-view-mode')}</dt>
                        <dd class="profile-visibility">
                            ${getCareerProfileVisibilityLabel(data, t)}
                        </dd>
                        ${this._renderStudiesMeta(profile)}
                        ${
                            workLocationLabels && workLocationLabels.length
                                ? html`
                                      <dt>
                                          ${this._i18n.t('career-profile-form.field-preferred-work-location')}
                                      </dt>
                                      <dd>
                                          ${this._renderWorkLocationList(
                                              workLocationLabels.map((label) =>
                                                  label.split(', ').slice(0, 2).join(', '),
                                              ),
                                          )}
                                      </dd>
                                  `
                                : ''
                        }
                        ${
                            jobCategoryLabels.length > 0
                                ? html`
                                      <dt>
                                          ${this._i18n.t('career-profile-form.field-job-category')}
                                      </dt>
                                      <dd>${jobCategoryLabels.join(', ')}</dd>
                                  `
                                : ''
                        }
                        ${
                            data.availability
                                ? html`
                                      <dt>
                                          ${this._i18n.t('career-profile-form.field-availability')}
                                      </dt>
                                      <dd>${this.formatDate(data.availability)}</dd>
                                  `
                                : ''
                        }
                        ${
                            this._getFields(profile)
                                ? html`
                                      <dt>${this._i18n.t('career-profile-form.field-fields')}</dt>
                                      <dd>${this._getFields(profile)}</dd>
                                  `
                                : ''
                        }
                        ${
                            previousExperience
                                ? html`
                                      <dt>
                                          ${this._i18n.t('career-profile-form.field-previous-experience')}
                                      </dt>
                                      <dd>${previousExperience}</dd>
                                  `
                                : ''
                        }
                        ${
                            qualification.length
                                ? html`
                                      <dt>
                                          ${this._i18n.t('career-profile-form.field-qualification-view-mode')}
                                      </dt>
                                      <dd>${this._renderBulletpointList(qualification)}</dd>
                                  `
                                : ''
                        }
                        ${
                            this._getSkills(profile)
                                ? html`
                                      <dt>
                                          ${this._i18n.t('career-profile-form.field-skills-view-mode')}
                                      </dt>
                                      <dd>${this._getSkills(profile)}</dd>
                                  `
                                : ''
                        }
                        ${
                            personalInterests.length
                                ? html`
                                      <dt>
                                          ${this._i18n.t('career-profile-form.field-personal-interests')}
                                      </dt>
                                      <dd>${this._renderBulletpointList(personalInterests)}</dd>
                                  `
                                : ''
                        }
                        ${
                            this._getLanguages(profile)
                                ? html`
                                      <dt>
                                          ${this._i18n.t('career-profile-form.field-languages-view-mode')}
                                      </dt>
                                      <dd>${this._getLanguages(profile)}</dd>
                                  `
                                : ''
                        }
                        ${
                            data.website || data.linkUrl
                                ? this._renderMetaItem(
                                      t('career-profile-form.field-website'),
                                      html`
                                          <a
                                              href="${data.website || data.linkUrl}"
                                              target="_blank"
                                              rel="noopener noreferrer">
                                              ${data.website || data.linkUrl}
                                          </a>
                                      `,
                                  )
                                : ''
                        }
                    </dl>
                </div>
            </div>
        `;
    }

    _renderOverview() {
        const t = (key, opts) => this._i18n.t(key, opts);
        const ownProfiles = this._getOwnProfiles();

        return html`
            <section class="activity-header">
                <div>
                    <h2
                        class="career-profile-h2"
                        style="display: ${ownProfiles.length > 0 ? 'none' : 'block'}">
                        ${t('career-profile.title')}
                    </h2>
                    <p>${t('career-profile.description')}</p>
                </div>
                <button
                    class="button is-primary career-profile-btn"
                    type="button"
                    ?disabled="${ownProfiles.length > 0}"
                    @click="${() => this._openEditDialog()}">
                    <dbp-icon name="plus" aria-hidden="true"></dbp-icon>
                    ${t('career-profile.create-profile')}
                </button>
            </section>
            ${
                this._loadError
                    ? html`
                          <p class="notification is-danger">${t('career-profile.load-error')}</p>
                      `
                    : ''
            }
            ${
                this._loadingProfiles
                    ? html`
                          <dbp-mini-spinner text="${t('loading-message')}"></dbp-mini-spinner>
                      `
                    : ''
            }

            <div class="profile-list">
                ${
                    ownProfiles.length === 0 && !this._loadingProfiles
                        ? html`
                              <p>${t('career-profile.no-profiles')}</p>
                          `
                        : ownProfiles.map((profile) => this._renderProfileCard(profile))
                }
            </div>
        `;
    }

    _renderProfileDetail(profile) {
        const t = (key, opts) => this._i18n.t(key, opts);
        const data = profile.additionalData ?? {};
        const teaser = this._localized(profile, 'teaser', 'teaserEn');
        const isOwnProfile = this._isOwnProfile(profile);
        const previousExperience = this._localizedList(
            profile,
            'previousExperience',
            'previousExperienceEn',
        );
        const skills = this._localizedList(profile, 'skills', 'skillsEn');
        const languages = this._localizedList(profile, 'languages', 'languagesEn');
        const furtherQualifications = this._localizedList(
            profile,
            'furtherQualifications',
            'furtherQualificationsEn',
        );
        const personalInterests = this._localizedList(
            profile,
            'personalInterests',
            'personalInterestsEn',
        );

        return html`
            <span class="back-navigation">
                <button
                    type="button"
                    @click="${this._backToOverview}"
                    title="${t('career-profile.back-to-profiles')}">
                    <dbp-icon name="chevron-left"></dbp-icon>
                    ${t('career-profile.back-to-profiles')}
                </button>
            </span>

            <article class="profile-detail">
                <header>
                    <h2>${t('career-profile.own-profile-title')}</h2>
                </header>

                ${
                    teaser
                        ? html`
                              <p class="profile-teaser">${teaser}</p>
                          `
                        : ''
                }

                <p class="summary">${this._localized(profile, 'summary', 'summaryEn')}</p>

                ${this._renderStudiesSection(profile)}
                ${this._renderProfileSelectSection(
                    profile,
                    'career-profile-form.field-fields',
                    data.fields,
                    getCareerProfileFieldLabels,
                )}
                ${
                    normalizeWorkLocations(data.workLocations).length
                        ? html`
                              <section>
                                  <h3>${t('career-profile-form.field-locations')}</h3>
                                  ${this._renderWorkLocations(profile)}
                              </section>
                          `
                        : ''
                }

                <dl class="profile-meta">
                    ${
                        isOwnProfile
                            ? this._renderMetaItem(
                                  t('career-profile-form.field-visibility-view-mode'),
                                  getCareerProfileVisibilityLabel(data, t),
                              )
                            : ''
                    }
                    ${this._renderMetaItem(
                        t('career-profile-form.field-availability'),
                        data.availability,
                    )}
                    ${
                        data.website || data.linkUrl
                            ? this._renderMetaItem(
                                  t('career-profile-form.field-website'),
                                  html`
                                      <a
                                          href="${data.website || data.linkUrl}"
                                          target="_blank"
                                          rel="noopener noreferrer">
                                          ${data.website || data.linkUrl}
                                      </a>
                                  `,
                              )
                            : ''
                    }
                </dl>

                ${
                    previousExperience.length
                        ? html`
                              <section>
                                  <h3>${t('career-profile-form.field-previous-experience')}</h3>
                                  ${this._renderList(previousExperience)}
                              </section>
                          `
                        : ''
                }
                ${
                    skills.length
                        ? html`
                              <section>
                                  <h3>${t('career-profile-form.field-skills-view-mode')}</h3>
                                  ${this._renderList(skills)}
                              </section>
                          `
                        : ''
                }
                ${
                    furtherQualifications.length
                        ? html`
                              <section>
                                  <h3>${t('career-profile-form.field-qualification-view-mode')}</h3>
                                  ${this._renderList(furtherQualifications)}
                              </section>
                          `
                        : ''
                }
                ${
                    personalInterests.length
                        ? html`
                              <section>
                                  <h3>${t('career-profile-form.field-personal-interests')}</h3>
                                  ${this._renderList(personalInterests)}
                              </section>
                          `
                        : ''
                }
                ${
                    languages.length
                        ? html`
                              <section>
                                  <h3>${t('career-profile-form.field-languages-view-mode')}</h3>
                                  ${this._renderList(languages)}
                              </section>
                          `
                        : ''
                }
            </article>

            ${
                isOwnProfile
                    ? html`
                          <div class="owner-actions">
                              <button
                                  class="button is-secondary"
                                  type="button"
                                  @click="${() => this._openEditDialog(profile)}">
                                  ${t('career-profile.edit-profile')}
                              </button>
                              <button
                                  class="button is-secondary"
                                  type="button"
                                  @click="${() => this._openDeleteDialog(profile)}">
                                  ${t('career-profile.delete-profile')}
                              </button>
                              <button
                                  class="button is-primary"
                                  type="button"
                                  @click="${() => this._openSubmissions(profile)}">
                                  ${t('career-profile.view-submissions')}
                              </button>
                          </div>
                      `
                    : html`
                          <dbp-career-profile-interest-form
                              lang="${this.lang}"
                              .auth="${this.auth}"
                              entry-point-url="${this.entryPointUrl}"
                              form-identifier="${profile.identifier}"
                              .profile="${profile}"></dbp-career-profile-interest-form>
                      `
            }
        `;
    }

    _renderMetaItem(label, value) {
        if (!value) {
            return '';
        }

        return html`
            <div>
                <dt>${label}</dt>
                <dd>${value}</dd>
            </div>
        `;
    }

    _renderSubmissions(profile) {
        const t = (key, opts) => this._i18n.t(key, opts);

        return html`
            <span class="back-navigation">
                <button
                    type="button"
                    @click="${this._backToOverview}"
                    title="${t('career-profile.back-to-profile')}">
                    <dbp-icon name="chevron-left"></dbp-icon>
                    ${t('career-profile.back-to-profile')}
                </button>
            </span>

            <section class="submissions-view">
                <h2>${t('career-profile.submissions-title')}</h2>

                ${
                    this._loadingSubmissions
                        ? html`
                              <dbp-mini-spinner text="${t('loading-message')}"></dbp-mini-spinner>
                          `
                        : ''
                }
                ${
                    this._submissionsLoadError
                        ? html`
                              <p class="notification is-danger">
                                  ${t('career-profile.submissions-load-error')}
                              </p>
                          `
                        : ''
                }
                ${
                    !this._loadingSubmissions && this._submissions.length === 0
                        ? html`
                              <p>${t('career-profile.no-submissions')}</p>
                          `
                        : ''
                }

                <div class="submission-list">
                    ${this._submissions.map((submission) => this._renderSubmission(submission))}
                </div>
            </section>
        `;
    }

    _renderSubmission(submission) {
        const t = (key, opts) => this._i18n.t(key, opts);
        const data = submission.data ?? {};

        return html`
            <article class="submission-card">
                <h3>${data.companyName || t('career-profile.unknown-company')}</h3>
                <dl class="profile-meta">
                    ${this._renderMetaItem(
                        t('career-profile-form.interest-contact-name'),
                        data.contactName,
                    )}
                    ${this._renderMetaItem(
                        t('career-profile-form.interest-contact-email'),
                        data.contactEmail
                            ? html`
                                  <a href="mailto:${data.contactEmail}">${data.contactEmail}</a>
                              `
                            : '',
                    )}
                </dl>
                ${
                    data.message
                        ? html`
                              <section>
                                  <h4>${t('career-profile-form.interest-message')}</h4>
                                  <p>${data.message}</p>
                              </section>
                          `
                        : ''
                }
            </article>
        `;
    }

    async _saveProfile() {
        const formElement = this._('#career-profile-edit-form');

        if (!formElement) {
            return;
        }

        this._isSubmitting = true;
        try {
            await formElement.submit();
        } finally {
            this._isSubmitting = false;
        }
    }

    /**
     * Moves focus from the skip link at the end of the profile form to the primary
     * save button in the pinned modal header. Falls back to the action bar while the
     * save button is disabled and therefore not focusable.
     */
    _skipToProfileSaveButton() {
        const saveButton = this._('#career-profile-save-button');
        if (saveButton && !saveButton.disabled) {
            saveButton.focus();
            return;
        }

        this._('#career-profile-actions-bar')?.focus();
    }

    /**
     * Moves focus to the modal's close button. It lives inside the modal's shadow
     * root, so we have to go through the modal's public API.
     */
    _skipToProfileCloseButton() {
        this._('#career-profile-edit-modal')?.focusCloseButton();
    }

    _renderEditModal() {
        const t = (key, opts) => this._i18n.t(key, opts);
        const title = this._editDialogProfile
            ? t('career-profile.edit-profile')
            : t('career-profile.create-profile');

        return html`
            <dbp-modal
                id="career-profile-edit-modal"
                modal-id="career-profile-edit-modal"
                subscribe="lang"
                sticky-footer
                class="modal-width">
                <div slot="title">
                    <h2 class="modal-title">${title}</h2>
                </div>
                <div slot="header" class="modal-header">
                    <div id="career-profile-actions-bar" class="dialog-actions-bar" tabindex="-1">
                        <p class="required-field-note">
                            <span class="required-asterisk">*</span>
                            ${t('career-profile-form.required-field-note')}
                        </p>
                    </div>
                </div>
                <div slot="content">
                    <dbp-notification
                        id="career-profile-form-notification"
                        lang="${this.lang}"></dbp-notification>
                    <dbp-career-profile-edit-form
                        id="career-profile-edit-form"
                        class="career-profile-edit-form"
                        lang="${this.lang}"
                        lang-dir="${this.langDir}"
                        .auth="${this.auth}"
                        entry-point-url="${this.entryPointUrl}"
                        .existingForm="${this._editDialogProfile}"
                        .currentStudentStudies="${this._currentStudentStudies}"
                        @dbp-edit-form-saved="${
                            this._handleProfileSaved
                        }"></dbp-career-profile-edit-form>

                    <!--
                        Skip links to the dialog actions, which sit in the pinned modal header
                        and therefore come before the form in the tab order.
                    -->
                    <div class="skip-links">
                        <button
                            type="button"
                            class="skip-link"
                            @click="${this._skipToProfileSaveButton}">
                            ${t('career-profile-form.skip-to-save-button', {
                                label: t('career-profile-form.save-profile'),
                            })}
                        </button>
                        <button
                            type="button"
                            class="skip-link"
                            @click="${this._skipToProfileCloseButton}">
                            ${t('career-profile-form.skip-to-close-button')}
                        </button>
                    </div>
                </div>
                <div slot="footer" class="sticky-footer">
                    <dbp-button
                        type="is-secondary"
                        no-spinner-on-click
                        @click="${() => this._('#career-profile-edit-modal')?.close()}">
                        <dbp-icon name="close" aria-hidden="true"></dbp-icon>
                        <span class="button-label">${t('career-profile-form.cancel')}</span>
                    </dbp-button>
                    <button
                        id="career-profile-save-button"
                        class="button is-primary save-button"
                        type="button"
                        ?disabled="${this._isSubmitting}"
                        @click="${() => this._saveProfile()}">
                        ${
                            this._isSubmitting
                                ? html`
                                      <dbp-mini-spinner></dbp-mini-spinner>
                                  `
                                : html`
                                      <dbp-icon name="save" aria-hidden="true"></dbp-icon>
                                  `
                        }
                        <span class="button-label">${t('career-profile-form.save-profile')}</span>
                    </button>
                </div>
            </dbp-modal>
        `;
    }

    _renderDeleteModal() {
        const t = (key, opts) => this._i18n.t(key, opts);
        const profileName =
            this._deleteDialogProfile?.additionalData?.visibleName ||
            this._deleteDialogProfile?.formName ||
            '';

        return html`
            <dbp-modal
                id="career-profile-delete-modal"
                modal-id="career-profile-delete-modal"
                subscribe="lang"
                class="modal-width">
                <div slot="title">
                    <h2 class="modal-title">${t('career-profile.delete-dialog-title')}</h2>
                </div>
                <div slot="content" class="delete-dialog-content">
                    <p>${t('career-profile.delete-dialog-message', {name: profileName})}</p>
                    <div class="delete-dialog-actions">
                        <button
                            class="button is-primary"
                            type="button"
                            ?disabled="${this._isDeletingProfile}"
                            @click="${() => this._deleteProfile()}">
                            ${
                                this._isDeletingProfile
                                    ? html`
                                          <dbp-mini-spinner></dbp-mini-spinner>
                                      `
                                    : html`
                                          <dbp-icon name="trash" aria-hidden="true"></dbp-icon>
                                      `
                            }
                            <span class="button-label">
                                ${t('career-profile.delete-dialog-confirm')}
                            </span>
                        </button>
                    </div>
                </div>
            </dbp-modal>
        `;
    }

    render() {
        if (!this.isLoggedIn() && !this.isAuthPending()) {
            return html`
                <dbp-login-required-warning
                    subscribe="auth,lang"
                    @dbp-login-requested=${this._onLoginClicked}></dbp-login-required-warning>
            `;
        }

        const {pathSegments} = this.getRoutingData();
        const isSubmissionsRoute = pathSegments[0] === 'submissions';

        return html`
            ${
                this._selectedProfile
                    ? isSubmissionsRoute
                        ? this._renderSubmissions(this._selectedProfile)
                        : this._renderProfileDetail(this._selectedProfile)
                    : this._renderOverview()
            }
            ${this._renderEditModal()} ${this._renderDeleteModal()}
        `;
    }

    _onLoginClicked(event) {
        this.sendSetPropertyEvent('requested-login-status', 'logged-in');
        event.preventDefault();
    }

    static get styles() {
        return css`
            ${commonStyles.getGeneralCSS()}
            ${commonStyles.getButtonCSS()}
            ${commonStyles.getNotificationCSS()}
            ${listMarkerStyles}

            :host {
                display: block;
            }

            h2 {
                margin: 0;
                font-weight: 300;
            }
            .career-profile-h2 {
                display: block;
            }

            .career-profile-btn {
                margin-top: 0.75em;
            }
            .submissions-view h2 {
                margin-bottom: 20px;
            }
            .profile-card-header {
                display: flex;
                justify-content: space-between;
                width: 100%;
            }

            .profile-card {
                gap: 0;
                margin-top: 1rem;
            }

            .owner-actions {
                display: flex;
                gap: 1rem;
            }

            .profile-card {
                display: flex;
                flex-direction: column;
                align-items: flex-start;
                justify-content: space-between;
                border: 1px solid var(--dbp-content);
                padding: 1rem;
            }

            dl {
                display: flex;
                flex-direction: column;
                margin-top: 1em;
            }

            /* All subtitles of the view mode share the same styling, no matter whether they are
               rendered as a definition term or as a section heading */
            dt,
            .profile-detail h3,
            .submission-card h4 {
                font-weight: bolder;
                font-size: 1em;
                margin: 0;
            }

            .profile-detail h3,
            .submission-card h4 {
                margin-bottom: 0.25rem;
            }

            .submission-card a {
                color: var(--dbp-override-primary);
            }
            .profile-detail section {
                margin-bottom: 0.75rem;
            }

            .profile-detail ul:not(.tag-list) {
                margin: 0;
                padding-left: 2px;
            }

            .profile-detail li {
                line-height: 1.55;
            }

            dd {
                margin-left: 2px;
                margin-bottom: 0.75rem;
            }

            .contact-wrapper {
                display: flex;
                flex-direction: row;
            }
            .contact-wrapper dt {
                font-size: 1rem;
            }

            .contact-value {
                margin: 0;
                margin-left: 3px;
            }

            .additional-note {
                font-size: 14px;
                color: var(--dbp-override-muted);
            }

            .career-profile-wrapper {
                margin-top: 1.5em;
            }

            .student-teaser {
                font-weight: bolder;
                font-size: 1.25rem;
            }

            .industry-list {
                padding: 0;
            }

            .tag {
                margin-bottom: 5px;
            }

            .bulletpoints-list {
                margin: 0;
                padding-left: 2px;
            }

            .industry-list,
            .field-list,
            .work-location-list,
            .studyProgram-list ul {
                list-style: none;
                padding: 0;
            }

            .tag,
            .work-location-list-item {
                display: inline-block;
                border: 1px solid var(--dbp-content);
                border-radius: 2px;
                padding: 0.1rem 0.4rem;
                font-size: 1rem;
                color: var(--dbp-content);
            }

            .activity-header {
                margin-bottom: 1.5rem;
            }

            .modal-title {
                font-weight: 300;
                margin: 0;
            }

            .activity-header h2,
            .profile-detail h2 {
                margin-top: 0;
                font-weight: 300;
                font-size: 1.5em;
            }
            .profile-list,
            .submission-list {
                display: grid;
                gap: 1rem;
            }

            .profile-detail,
            .submission-card {
                border: var(--dbp-border);
                border-radius: var(--dbp-border-radius);
                padding: 1rem;
            }

            .submission-card h3 {
                margin: 0 0 0.35rem 0;
            }

            .profile-card-actions,
            .owner-actions {
                flex-wrap: wrap;
                justify-content: flex-end;
                display: flex;
                gap: 5px;
            }

            .profile-name,
            .hint {
                color: var(--dbp-muted);
                margin: 0 0 0.5rem 0;
            }

            .summary {
                line-height: 1.55;
            }

            .multiline-text {
                white-space: pre-line;
            }

            .profile-teaser {
                font-size: 1.25rem;
                font-weight: 700;
                line-height: 1.5;
                margin: 0 0 1rem 0;
            }

            .profile-meta {
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 0.75rem 1rem;
                margin: 1rem 0;
            }

            .profile-meta dd {
                margin: 0;
            }

            .back-navigation {
                display: inline-block;
                margin-bottom: 1rem;
                padding-top: 1rem;
            }

            .back-navigation button {
                border: 0;
                padding: 0;
                background: none;
                color: inherit;
                font: inherit;
                cursor: pointer;
            }

            .back-navigation dbp-icon {
                font-size: 0.8em;
                padding-right: 7px;
                padding-bottom: 2px;
            }

            .back-navigation:hover {
                color: var(--dbp-hover-color, var(--dbp-content));
                background-color: var(--dbp-hover-background-color);
            }

            .back-navigation:hover::before {
                background-color: var(--dbp-hover-color, var(--dbp-content));
            }

            .owner-actions {
                margin-top: 1rem;
            }

            .required-field-note {
                margin-top: 0;
            }

            .required-asterisk {
                color: var(--dbp-accent);
            }

            .dialog-actions-bar {
                display: flex;
                justify-content: space-between;
            }

            .save-button {
                height: max-content;
            }

            /* Fallback focus target while the save button is disabled */
            #career-profile-actions-bar:focus {
                outline: none;
            }

            #career-profile-actions-bar:focus-visible {
                outline: 1px solid var(--dbp-accent);
                outline-offset: 2px;
            }

            /* Skip links: hidden until they receive keyboard focus */
            .skip-link {
                position: absolute !important;
                clip: rect(1px, 1px, 1px, 1px);
                overflow: hidden;
                height: 1px;
                width: 1px;
                word-wrap: normal;
                appearance: none;
                border: none;
                padding: 0;
                background: none;
                font: inherit;
                color: var(--dbp-accent);
                text-decoration: underline;
                cursor: pointer;
            }

            .skip-link:focus-visible {
                position: static !important;
                clip: auto;
                overflow: visible;
                display: inline-block;
                height: auto;
                width: auto;
            }

            /* Only the focused link becomes visible, so the gap never shows twice */
            .skip-links:focus-within {
                display: flex;
                margin-top: 1rem;
            }

            .delete-dialog-actions {
                display: flex;
                flex-wrap: wrap;
                gap: 1rem;
                justify-content: flex-end;
                margin-top: 1.5rem;
            }

            .sticky-footer {
                display: flex;
                justify-content: flex-end;
                padding-top: 10px;
                gap: 10px;
            }
            .button {
                gap: 0.35rem;
            }

            .modal-width {
                --dbp-modal-min-width: min(95vw, 900px);
                --dbp-modal-max-width: min(95vw, 900px);
                --dbp-modal-max-height: 90vh;
                --dbp-modal-content-overflow-y: auto;
            }

            .career-profile-edit-form {
                --dbp-label-margin-bottom: 3px;
            }

            @media (max-width: 720px) {
                .activity-header,
                .profile-card {
                    display: grid;
                }

                .owner-actions {
                    justify-content: flex-start;
                }

                .profile-meta {
                    grid-template-columns: 1fr;
                }
            }

            @media (max-width: 540px) {
                .profile-card-header {
                    flex-direction: column;
                }

                .profile-card-actions {
                    display: flex;
                    margin-top: 0.5rem;
                }

                .btn-delete {
                    order: -1;
                    margin-right: auto;
                }

                .profile-card {
                    padding: 0.6rem;
                }
                .contact-wrapper {
                    display: flex;
                    flex-direction: column;
                }
            }

            @media (max-width: 560px) {
                .modal-width {
                    --dbp-modal-min-width: unset;
                    --dbp-modal-max-width: unset;
                    --dbp-modal-max-height: 90vh;
                    --dbp-modal-content-overflow-y: auto;
                }
            }
            @media (max-width: 350px) {
                .btn-delete {
                    margin-right: unset;
                }
            }
        `;
    }
}

commonUtils.defineCustomElement('dbp-bulletin-career-profile', CareerProfileActivity);
