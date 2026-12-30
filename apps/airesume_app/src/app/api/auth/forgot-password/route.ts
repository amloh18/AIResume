import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/database';
import User from '@/models/User';
import crypto from 'crypto';

export async function POST(request: NextRequest) {
  try {
    const { email } = await request.json();

    if (!email) {
      return NextResponse.json(
        { error: 'Email is required' },
        { status: 400 }
      );
    }

    await getConnection();

    // Find user by email (case insensitive) - include password field
    const user = await User.findOne({ 
      email: { $regex: new RegExp(`^${email}$`, 'i') } 
    }).select('+password');
    
    if (!user) {
      return NextResponse.json(
        { 
          success: false,
          error: 'No account found with this email address. Please check your email address or create a new account if you haven\'t signed up yet.' 
        },
        { status: 404 }
      );
    }

    // Check if user can reset password
    const hasPassword = user.password && 
                       typeof user.password === 'string' && 
                       user.password.length > 0;
    
    // Check if email is from a custom domain (not Gmail/Google)
    const isCustomDomain = !email.includes('@gmail.com') && 
                          !email.includes('@googlemail.com') &&
                          !email.includes('@google.com');
    
    // Check if user has Google OAuth data
    const hasGoogleAuth = !!user.authProviderId;
    
    // Debug logging
    console.log('🔍 Password reset debug for:', email);
    console.log('   Password field type:', typeof user.password);
    console.log('   Password field value:', user.password ? 'EXISTS' : 'NULL/UNDEFINED');
    console.log('   Password length:', user.password ? user.password.length : 0);
    console.log('   Auth provider:', user.authProvider);
    console.log('   Auth Provider ID:', user.authProviderId || 'None');
    console.log('   Has password:', hasPassword);
    console.log('   Is custom domain:', isCustomDomain);
    console.log('   Has Google auth:', hasGoogleAuth);
    
    // Allow password reset if user has a password (regardless of auth method)
    // This handles NextAuth users with passwords, local users, and mixed scenarios
    if (hasPassword) {
      console.log('✅ Allowing password reset for user with password');
    } else {
      return NextResponse.json(
        { 
          success: false,
          error: 'This email is registered with a different sign-in method (Google, etc.). Please use the original sign-in method.' 
        },
        { status: 400 }
      );
    }

    // Generate reset token
    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenExpiry = new Date(Date.now() + 3600000); // 1 hour from now

    // Save reset token to user
    user.resetPasswordToken = resetToken;
    user.resetPasswordExpires = resetTokenExpiry;
    await user.save();

    // Create reset URL
    const resetUrl = `${process.env.NEXTAUTH_URL}/auth/reset-password?token=${resetToken}&email=${encodeURIComponent(email)}`;

    // Enqueue password reset email through the private worker (public app never sends emails directly)
    const { sendPasswordResetEmail } = await import('@/lib/email-service');
    await sendPasswordResetEmail(email, resetUrl, user.firstName || 'there');

    console.log('✅ Password reset email queued for:', email);
    return NextResponse.json({
      success: true,
      message: 'Password reset link has been sent to your email address. Please check your inbox and follow the instructions.'
    });
  } catch (error: any) {
    console.error('❌ Error sending password reset email:', error.message);
    console.error('❌ Full error:', error);
    return NextResponse.json(
      { error: 'Failed to send password reset email', details: error.message },
      { status: 500 }
    );
  }
}
