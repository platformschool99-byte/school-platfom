// --- CONFIGURATION ---
const SUPABASE_URL = https://rkhjkiayhxusjrqqfnpp.supabase.co/rest/v1/
const SUPABASE_ANON_KEY = eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJraGpraWF5aHh1c2pycXFmbnBwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5NjM3MzEsImV4cCI6MjExMTUzOTczMX0.ScQmXmqq9zKpUgPIeDftXtqTvpcayHYp0XWAJoAi8bM

// Initialize Supabase Client
const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// --- DOM ELEMENTS ---
const loginScreen = document.getElementById('login-screen');
const dashboardScreen = document.getElementById('dashboard-screen');
const phoneInput = document.getElementById('phone-input');
const otpSection = document.getElementById('otp-section');
const otpInput = document.getElementById('otp-input');
const loginError = document.getElementById('login-error');
const studentsContainer = document.getElementById('students-container');

// --- EVENT LISTENERS ---
document.getElementById('btn-send-otp').addEventListener('click', sendOTP);
document.getElementById('btn-verify-otp').addEventListener('click', verifyOTP);
document.getElementById('btn-logout').addEventListener('click', logout);

// --- FUNCTIONS ---
async function sendOTP() {
    const phone = phoneInput.value.trim();
    if (!phone) return showError("Please enter a phone number.");

    const { error } = await supabase.auth.signInWithOtp({ phone });
    if (error) showError(error.message);
    else {
        otpSection.classList.remove('hidden');
        showError(""); // Clear errors
        alert("OTP sent to " + phone);
    }
}

async function verifyOTP() {
    const phone = phoneInput.value.trim();
    const token = otpInput.value.trim();
    
    const { data, error } = await supabase.auth.verifyOtp({ phone, token, type: 'sms' });
    if (error) showError(error.message);
    else if (data.user) {
        loadDashboard(data.session.access_token);
    }
}

async function loadDashboard(token) {
    loginScreen.classList.add('hidden');
    dashboardScreen.classList.remove('hidden');

    // Call our custom Edge Function
    const res = await fetch(`${SUPABASE_URL}/functions/v1/student-dashboard`, {
        method: 'GET',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
        }
    });

    const data = await res.json();
    
    if (res.ok) {
        document.getElementById('parent-name').innerText = data.guardian;
        renderStudents(data.students);
    } else {
        showError(data.error || "Failed to load dashboard.");
    }
}

function renderStudents(students) {
    studentsContainer.innerHTML = ''; // Clear loading text

    if (!students || students.length === 0) {
        studentsContainer.innerHTML = '<p>No students linked to this account.</p>';
        return;
    }

    students.forEach(student => {
        const div = document.createElement('div');
        div.className = 'card';
        
        let invoicesHtml = student.invoices.map(inv => `
            <div class="item">
                <span>${inv.description}</span>
                <span class="badge ${inv.status === 'paid' ? 'badge-paid' : 'badge-open'}">
                    GHS ${((inv.amount_minor - inv.paid_minor) / 100).toFixed(2)}
                </span>
            </div>
        `).join('');

        let scoresHtml = student.scores.map(score => `
            <div class="item">
                <span>Rank ${score.rank_in_class || '-'}</span>
                <span>Grade ${score.grade_label || '-'} (${score.total_score})</span>
            </div>
        `).join('');

        div.innerHTML = `
            <h2>${student.first_name} ${student.last_name} (${student.student_id}) - ${student.current_class_level}</h2>
            <h3 style="font-size:0.9rem; margin-top:12px;">Outstanding Fees</h3>
            ${invoicesHtml || '<p style="font-size:0.8rem;">No outstanding fees.</p>'}
            
            <h3 style="font-size:0.9rem; margin-top:12px;">Recent Scores</h3>
            ${scoresHtml || '<p style="font-size:0.8rem;">No scores posted yet.</p>'}
        `;
        studentsContainer.appendChild(div);
    });
}

function logout() {
    supabase.auth.signOut();
    location.reload();
}

function showError(msg) {
    loginError.innerText = msg;
    loginError.classList.toggle('hidden', !msg);
}

// Check if already logged in on page load
async function checkSession() {
    const { data: { session } } = await supabase.auth.getSession();
    if (session) {
        loadDashboard(session.access_token);
    }
}
checkSession();