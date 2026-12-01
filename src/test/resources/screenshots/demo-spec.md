# Mobile App Launch

Spec for the 1.0 launch of the companion app. Items are tracked right here in the spec.

## Epic: Accounts

### Feature: Sign-up and login
- [x] Task: Email and password sign-up
- [x] Task: Sign in with Apple and Google
  - [x] Configure OAuth clients
  - [x] Handle account linking
- [x] Bug: Session expires after 5 minutes

### Feature: Profile
- [x] Task: Edit name and avatar
- [ ] Task: Delete account (GDPR)
  - [x] Backend purge job
  - [ ] Confirmation screen
- [ ] Chore: Migrate avatars to CDN

## Epic: Payments

### Feature: Subscriptions
- [x] Task: Integrate payment gateway
  - [x] Sandbox account
  - [ ] Production keys
- [ ] Task: Free trial flow
- [ ] Bug: Double charge on retry

### Feature: Receipts
- [ ] Task: Email receipts
- [ ] Task: Receipt history screen

## Epic: Launch

- [x] Milestone: Beta build to TestFlight
- [ ] Milestone: App Store review
- [ ] Task: Press kit and screenshots
