# Security Specification — By Osama

## 1. Data Invariants
1. **Closed Circle Gate**: Only verified Google users whose account is registered in `/members/{uid}` (either as the bootstrapped owner `ossoss123w@gmail.com` or by presenting an active `/invites/{inviteCode}`) may read or write any post, reel, story, comment, like, repost, or member profile.
2. **PII Isolation**: Email addresses are strictly isolated in `/members/{memberId}/private/info` and are readable/writable only by the owner or admin. Public `/members/{memberId}` profiles contain no emails or phone numbers.
3. **Self-Assigned Role Prevention**: Only `ossoss123w@gmail.com` with `email_verified == true` may create a member record with `role: 'admin'`; all other invited friends must create `role: 'member'` and cannot escalate `role` on update.
4. **Atomic Counters**: Creating or deleting a like, repost, or comment must atomically increment or decrement the parent post's `likesCount`, `repostsCount`, or `commentsCount` in the same batch (`existsAfter`/`getAfter`).
5. **Temporal & Author Integrity**: All `createdAt`/`updatedAt` timestamps must equal `request.time`, and `authorId`/`actorId`/`followerId` must strictly match `request.auth.uid`.
6. **Zero-Chat Enforcement**: There is no messages or direct-chat collection in the schema or rules.

## 2. Dirty Dozen Attack Payloads
1. **Unauthenticated Feed Scrape**: Anonymous `LIST /posts` without `request.auth`. -> `PERMISSION_DENIED`
2. **Outsider Read Attempt**: Signed-in Google user not in `/members/{uid}` attempting `LIST /posts` or `GET /stories/{id}`. -> `PERMISSION_DENIED`
3. **Fake Invite Registration**: Non-admin attempting `CREATE /members/{uid}` with non-existent or inactive `inviteCode`. -> `PERMISSION_DENIED`
4. **Self-Assigned Admin Escalation**: Invited friend attempting `CREATE /members/{uid}` with `role: 'admin'` or `UPDATE /members/{uid}` adding `role: 'admin'`. -> `PERMISSION_DENIED`
5. **Email Spoofing**: Token claiming `ossoss123w@gmail.com` with `email_verified: false` attempting admin write on `/invites/{code}`. -> `PERMISSION_DENIED`
6. **PII Leak Attempt**: Approved member B attempting `GET /members/{memberA}/private/info`. -> `PERMISSION_DENIED`
7. **Shadow Field Injection**: Member attempting `CREATE /posts/{postId}` with extra ghost field `isVerified: true`. -> `PERMISSION_DENIED`
8. **Author Spoofing**: Member A attempting `CREATE /posts/{postId}` with `authorId: memberB`. -> `PERMISSION_DENIED`
9. **ID Poisoning / DoW**: Member attempting `CREATE /posts/{200-char-invalid-id}` or `caption` > 2200 chars. -> `PERMISSION_DENIED`
10. **Desynced Counter Manipulation**: Member attempting `UPDATE /posts/{postId}` setting `likesCount: 99999` without a matching `/likes/{uid}` write. -> `PERMISSION_DENIED`
11. **Backdated Timestamp Attack**: Member attempting `CREATE /stories/{storyId}` with client-faked `createdAt` in the past. -> `PERMISSION_DENIED`
12. **Foreign Comment Deletion**: Member B attempting `DELETE /posts/{postId}/comments/{commentId}` authored by Member A on Member C's post. -> `PERMISSION_DENIED`
