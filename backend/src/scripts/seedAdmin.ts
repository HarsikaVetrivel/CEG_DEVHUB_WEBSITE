
import 'dotenv/config';

import { connectDatabase, disconnectDatabase } from '../config/database.js';
import User from '../models/User.js';

async function seedAdmin() {
  let connected = false;

  try {
    const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

    if (!adminEmail) {
      throw new Error('ADMIN_EMAIL environment variable is required.');
    }

    if (adminEmail !== '2023103588@student.annauniv.edu') {
      throw new Error('Unexpected admin email. Aborting.');
    }

    console.log('Connecting to MongoDB...');
    await connectDatabase();
    connected = true;

    console.log('Connected successfully.');

    // Find the existing account
    const user = await User.findOne({ email: adminEmail });

    if (!user) {
      throw new Error('Account not found. No changes made.');
    }

    // Prevent unintended account modifications
    if (user.role === 'ADMIN') {
      console.log('Account is already an ADMIN.');
    } else if (user.role === 'STUDENT') {
      user.role = 'ADMIN';

      // Preserve password, profile and email verification.
      await user.save();

      console.log('Existing account promoted to ADMIN!');
    } else {
      throw new Error('Unexpected user role. Promotion aborted.');
    }

    // Verify promotion
    const admin = await User.findOne({ email: adminEmail });

    if (!admin || admin.role !== 'ADMIN' || !admin.isActive) {
      throw new Error('Admin verification failed.');
    }

    console.log('\n========== ADMIN VERIFICATION ==========');
    console.log(`Email: ${admin.email}`);
    console.log(`Name: ${admin.fullName}`);
    console.log(`Role: ${admin.role}`);
    console.log(`Active: ${admin.isActive}`);
    console.log(`Email Verified: ${admin.emailVerified}`);
    console.log('Password: Preserved');
    console.log('========================================');

    console.log('\nAdmin promotion completed successfully!');

  } catch (error) {
    console.error('\nAdmin promotion failed:', error);
    process.exitCode = 1;

  } finally {
    if (connected) {
      try {
        await disconnectDatabase();
        console.log('Disconnected from MongoDB.');
      } catch (error) {
        console.error('Database disconnection failed:', error);
        process.exitCode = 1;
      }
    }
  }
}

seedAdmin();
